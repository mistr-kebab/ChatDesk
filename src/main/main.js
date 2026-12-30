const {
  app, BrowserWindow, shell, Menu, Tray, session, dialog, clipboard,
  globalShortcut, nativeTheme, Notification, screen,
} = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { healSessionEnv } = require('./env');
const { ACCENTS } = require('./accents');
const { loadAppIcon } = require('./icon');
const { DIVIDER_SCRIPT } = require('./injected/divider');
const { ACCOUNT_SCRIPT } = require('./injected/settings');
const { titlebarScript } = require('./injected/titlebar');
const { connectScript } = require('./injected/connect');
const {
  BROWSER_CONTROL_SCRIPT, FRAME_EXPAND_SCRIPT,
} = require('./injected/browser-control');

healSessionEnv();

const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

const DEFAULT_SETTINGS = {
  startMinimized: false,
  autostart: false,
  closeToTray: true,
  notifications: true,
  privacyBlur: false,
  hideMetaAI: false,
  hideStatus: false,
  hideChannels: false,
  themeMode: 'dark', // dark | light | system
  language: 'auto', // auto | en | de
  downloadDir: '',
  globalShortcut: true,
  hibernateMinutes: 30, // 0 = never; inactive hidden accounts only
  checkUpdates: true,
};

let tray;
const windows = new Map();
const unread = new Map();
const lastActiveAt = new Map();
let accounts = [{ id: 'main', name: 'Account 1' }];
let activeId = 'main';
let splash;
let accentName = 'Purple';
let settings = { ...DEFAULT_SETTINGS };
let splashValue = 18;
let splashText = 'Connecting…';
let quitting = false;
let loaderDone = false;
let resendingEscape = false;
let updateInfo = null; // {version,url} when a newer release exists
let updateCheckedAt = 0;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function locale() {
  if (settings.language === 'de' || settings.language === 'en') return settings.language;
  try { return /^de/i.test(app.getLocale() || '') ? 'de' : 'en'; } catch { return 'en'; }
}
const STR = {
  en: {
    connecting: 'Connecting…', loadingChats: 'Loading your chats…',
    almost: 'Almost there…', reloading: 'Reloading ChatDesk…',
    retrying: 'Connection hiccup — retrying…', offline: 'You appear to be offline — retrying…',
    update: (v) => `ChatDesk ${v} is available`,
  },
  de: {
    connecting: 'Verbinden…', loadingChats: 'Chats werden geladen…',
    almost: 'Fast fertig…', reloading: 'ChatDesk wird neu geladen…',
    retrying: 'Verbindungsproblem — neuer Versuch…', offline: 'Du scheinst offline zu sein — neuer Versuch…',
    update: (v) => `ChatDesk ${v} ist verfügbar`,
  },
};
const t = () => STR[locale()];

function logLine(msg) {
  try {
    const file = path.join(app.getPath('userData'), 'chatdesk.log');
    try {
      if (fs.statSync(file).size > 512 * 1024) fs.renameSync(file, `${file}.old`);
    } catch { /* no log yet */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* logging is best-effort */ }
}

function activeWindow() {
  const w = windows.get(activeId);
  return w && !w.isDestroyed() ? w : null;
}
function focusWhatsApp() {
  const w = activeWindow();
  if (w && !w.webContents.isDestroyed()) w.webContents.focus();
}
function bringToFront(w, keepOnTop = false) {
  if (!w || w.isDestroyed()) return;
  try { app.focus({ steal: true }); } catch { /* older Electron */ }
  if (w.isMinimized()) w.restore();
  w.show();
  w.moveTop();
  // GNOME focus-stealing prevention leaves a window shown without a
  // user gesture in the background; a brief always-on-top toggle
  // forces it to the foreground, then normal stacking resumes.
  w.setAlwaysOnTop(true);
  w.focus();
  if (!keepOnTop) setTimeout(() => { if (!w.isDestroyed()) w.setAlwaysOnTop(false); }, 350);
}
function showSplash() {
  if (!splash || splash.isDestroyed()) createSplash();
  else bringToFront(splash, true);
}
function showWindow() {
  let w = activeWindow();
  if (!w) { // active account may have hibernated
    const acct = accounts.find((a) => a.id === activeId) || accounts[0];
    w = createAccountWindow(acct);
    w.__chatdeskPendingShow = true;
    return;
  }
  lastActiveAt.set(activeId, Date.now());
  if (!w.__chatdeskReady) {
    w.__chatdeskPendingShow = true;
    if (!loaderDone) showSplash();
    return;
  }
  if (w.__chatdeskWantMaximized && !w.isMaximized()) w.maximize();
  bringToFront(w);
  focusWhatsApp();
}
function revealAccountWindow(id) {
  const target = windows.get(id);
  if (!target || target.isDestroyed()) return;
  target.__chatdeskPendingShow = false;
  lastActiveAt.set(id, Date.now());
  for (const [wid, w] of windows) {
    if (wid !== id && !w.isDestroyed() && w.isVisible()) w.hide();
  }
  if (target.__chatdeskWantMaximized && !target.isMaximized()) target.maximize();
  bringToFront(target);
  target.webContents.focus();
}
app.on('second-instance', showWindow);

async function closeChatWithEscape(contents) {
  try {
    await contents.executeJavaScript(
      'if (document.activeElement && document.activeElement.blur) document.activeElement.blur();',
    );
  } catch { /* send anyway */ }
  resendingEscape = true;
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  resendingEscape = false;
}

// Top-level windows only (no webview/WebContentsView): child views
// swallowed physical keyboard input on Linux (see git history).
function handleShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    if (key === 'escape' && !resendingEscape) {
      event.preventDefault();
      closeChatWithEscape(contents);
      return;
    }
    if (input.control && !input.alt && !input.meta) {
      if (key === 'tab') {
        event.preventDefault();
        const i = accounts.findIndex((a) => a.id === activeId);
        const next = accounts[(i + (input.shift ? -1 : 1) + accounts.length) % accounts.length];
        if (next) switchAccount(next.id);
      } else if (input.shift && key === 'a') {
        event.preventDefault();
        addAccount();
      } else if (/^[1-9]$/.test(key)) {
        const target = accounts[Number(key) - 1];
        if (target) { event.preventDefault(); switchAccount(target.id); }
      }
    }
  });
}

function setProgress(value, text) {
  splashValue = value;
  splashText = text;
  if (loaderDone || !splash || splash.isDestroyed()) return;
  const [accent, bubble] = ACCENTS[accentName] || ACCENTS.Purple;
  splash.webContents.send('loader-progress', { value, text, accent, bubble });
}
function finishLoading() {
  if (loaderDone) return;
  loaderDone = true;
  if (splash && !splash.isDestroyed()) splash.close();
  splash = null;
  showWindow(); // manual launch / reload: always foreground
}

// ---------- Persistence (atomic, with backup) ----------
function accountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}
function sanitizeSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    if (typeof DEFAULT_SETTINGS[k] === 'boolean' && typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  if (['dark', 'light', 'system'].includes(raw.themeMode)) out.themeMode = raw.themeMode;
  if (['auto', 'en', 'de'].includes(raw.language)) out.language = raw.language;
  if (typeof raw.downloadDir === 'string') out.downloadDir = raw.downloadDir.slice(0, 500);
  if ([0, 5, 15, 30, 60].includes(raw.hibernateMinutes)) out.hibernateMinutes = raw.hibernateMinutes;
  return out;
}
function parseAccounts(data) {
  if (!data || !Array.isArray(data.accounts) || !data.accounts.length) return false;
  const seen = new Set();
  const clean = [];
  for (const a of data.accounts) {
    if (!a || !/^[a-z0-9-]{1,64}$/i.test(a.id || '') || seen.has(a.id)) continue;
    seen.add(a.id);
    clean.push({
      id: a.id,
      name: String(a.name || 'Account').slice(0, 30),
      phone: /^\d{7,15}$/.test(a.phone || '') ? a.phone : undefined,
      avatar: /^https:\/\//.test(a.avatar || '') ? a.avatar : undefined,
      windowState: (a.windowState && typeof a.windowState === 'object') ? a.windowState : undefined,
    });
  }
  if (!clean.length) return false;
  accounts = clean;
  activeId = accounts.some((a) => a.id === data.activeId) ? data.activeId : accounts[0].id;
  if (ACCENTS[data.accent]) accentName = data.accent;
  settings = sanitizeSettings(data.settings);
  return true;
}
function loadAccounts() {
  for (const file of [accountsFile(), `${accountsFile()}.bak`]) {
    try {
      if (parseAccounts(JSON.parse(fs.readFileSync(file, 'utf8')))) return;
    } catch { /* try backup / defaults */ }
  }
}
let saveTimer = null;
function saveAccounts(immediate = false) {
  const write = () => {
    saveTimer = null;
    try {
      const file = accountsFile();
      const tmp = `${file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(
        { accounts, activeId, accent: accentName, settings }, null, 2,
      ), { mode: 0o600 });
      try { fs.copyFileSync(file, `${file}.bak`); } catch { /* first write */ }
      fs.renameSync(tmp, file);
    } catch (e) { logLine(`saveAccounts failed: ${e.message}`); }
  };
  if (immediate) { if (saveTimer) clearTimeout(saveTimer); write(); return; }
  if (!saveTimer) saveTimer = setTimeout(write, 400);
}

function partitionFor(id) {
  return id === 'main' ? 'persist:chatdesk' : `persist:chatdesk-${id}`;
}

function isWhatsAppUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname === 'web.whatsapp.com';
  } catch { return false; }
}
function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (['https:', 'http:', 'mailto:'].includes(u.protocol)) {
      shell.openExternal(url);
      return true;
    }
  } catch { /* ignore */ }
  logLine(`blocked external URL scheme: ${String(url).slice(0, 80)}`);
  return false;
}

const sessionsReady = new Set();
function setupSession(partition) {
  const s = session.fromPartition(partition);
  s.setUserAgent(CHROME_UA);
  if (sessionsReady.has(partition)) return s;
  sessionsReady.add(partition);
  const allowed = new Set([
    'clipboard-sanitized-write', 'media', 'notifications', 'fullscreen',
  ]);
  const permitted = (permission, url) => allowed.has(permission)
    && isWhatsAppUrl(url || '')
    && (permission !== 'notifications' || settings.notifications);
  s.setPermissionRequestHandler((contents, permission, callback) => {
    callback(permitted(permission, contents.getURL()));
  });
  s.setPermissionCheckHandler((contents, permission, requestingOrigin) => (
    permitted(permission, requestingOrigin || (contents && contents.getURL()) || '')
  ));
  s.on('will-download', (_e, item) => {
    const dir = settings.downloadDir && fs.existsSync(settings.downloadDir)
      ? settings.downloadDir : app.getPath('downloads');
    let name = path.basename(item.getFilename() || 'download');
    let dest = path.join(dir, name);
    const ext = path.extname(name);
    const base = name.slice(0, name.length - ext.length);
    for (let i = 1; fs.existsSync(dest); i += 1) dest = path.join(dir, `${base} (${i})${ext}`);
    item.setSavePath(dest);
    item.once('done', (_ev, state) => {
      logLine(`download ${state}: ${dest}`);
      if (state === 'completed' && settings.notifications && Notification.isSupported()) {
        const n = new Notification({ title: 'ChatDesk', body: name });
        n.on('click', () => shell.showItemInFolder(dest));
        n.show();
      }
    });
  });
  return s;
}

function accountState() {
  return {
    activeId,
    version: app.getVersion(),
    locale: locale(),
    settings,
    update: updateInfo,
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, unread: unread.get(a.id) || 0,
      phone: a.phone || '', avatar: a.avatar || '',
      hibernated: !windows.has(a.id),
    })),
  };
}
// Inject the settings script once per document; afterwards only
// push small state updates (unread changes used to re-execute the
// whole script).
function refreshAccountBars(onlyId = null) {
  const state = JSON.stringify(accountState());
  for (const [id, w] of windows) {
    if (onlyId && id !== onlyId) continue;
    if (w.isDestroyed() || w.webContents.isDestroyed()) continue;
    const wa = w.webContents;
    const push = `window.__chatdeskSetAccounts && window.__chatdeskSetAccounts(${state});`
      + `window.__chatdeskSetAccent && window.__chatdeskSetAccent(${JSON.stringify(accentName)});`;
    if (wa.__chatdeskSettingsInjected) {
      wa.executeJavaScript(push).catch(() => { wa.__chatdeskSettingsInjected = false; });
    } else {
      wa.__chatdeskSettingsInjected = true;
      wa.executeJavaScript(`${ACCOUNT_SCRIPT}\n${push}`)
        .catch(() => { wa.__chatdeskSettingsInjected = false; });
    }
  }
}
function refreshBadge() {
  const total = [...unread.values()].reduce((n, c) => n + c, 0);
  if (app.setBadgeCount) app.setBadgeCount(total);
  if (tray) tray.setToolTip(total ? `ChatDesk (${total} unread)` : 'ChatDesk');
}

function switchAccount(id) {
  if (!accounts.some((a) => a.id === id)) return;
  lastActiveAt.set(activeId, Date.now());
  activeId = id;
  lastActiveAt.set(id, Date.now());
  saveAccounts();
  let target = windows.get(id);
  if (!target || target.isDestroyed()) {
    target = createAccountWindow(accounts.find((a) => a.id === id));
  }
  if (target.__chatdeskReady) revealAccountWindow(id);
  else target.__chatdeskPendingShow = true;
  refreshAccountBars();
  rebuildMenus();
}
function addAccount() {
  const id = `acct-${Date.now().toString(36)}`;
  let n = accounts.length + 1;
  while (accounts.some((a) => a.name === `Account ${n}`)) n += 1;
  accounts.push({ id, name: `Account ${n}` });
  saveAccounts(true);
  switchAccount(id);
}
async function removeAccount(id) {
  if (accounts.length <= 1) return;
  const acct = accounts.find((a) => a.id === id);
  if (!acct) return;
  const { response } = await dialog.showMessageBox(activeWindow() || undefined, {
    type: 'warning',
    buttons: ['Remove account', 'Cancel'],
    defaultId: 1, cancelId: 1,
    message: `Remove ${acct.name}?`,
    detail: 'This logs the account out of ChatDesk and deletes its '
      + 'local session. Your WhatsApp account itself is not affected.',
  });
  if (response !== 0) return;
  const w = windows.get(id);
  if (w && !w.isDestroyed()) w.destroy();
  windows.delete(id);
  unread.delete(id);
  accounts = accounts.filter((a) => a.id !== id);
  try { await session.fromPartition(partitionFor(id)).clearStorageData(); } catch { /* gone */ }
  if (activeId === id) activeId = accounts[0].id;
  saveAccounts(true);
  switchAccount(activeId);
  refreshBadge();
}
function renameAccount(id) {
  const acct = accounts.find((a) => a.id === id);
  if (!acct) return;
  const prompt = new BrowserWindow({
    width: 340, height: 170, resizable: false, center: true,
    parent: activeWindow() || undefined, modal: !!activeWindow(),
    backgroundColor: '#111114', title: 'Rename account',
    icon: loadAppIcon(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  prompt.setMenuBarVisibility(false);
  const html = `<!doctype html><meta charset="utf-8">
    <style>body{background:#111114;color:#e9edef;font-family:sans-serif;margin:20px}
    label{font-size:13px;color:#aebac1}
    input{width:100%;box-sizing:border-box;margin:8px 0 14px;padding:9px;
    background:#1d2027;border:1px solid #2a2f36;border-radius:6px;color:#e9edef;
    font-size:14px;outline:none}input:focus{border-color:#8b5cf6}
    button{background:#8b5cf6;color:#fff;border:0;border-radius:6px;padding:8px 16px;
    font-size:13px;cursor:pointer;float:right}</style>
    <label>Account name</label>
    <input id="n" maxlength="30" value="${acct.name.replace(/"/g, '&quot;')}">
    <button id="s">Save</button>
    <script>const i=document.getElementById('n');i.focus();i.select();
    const save=()=>console.log('__chatdesk_rename__:'+i.value);
    document.getElementById('s').onclick=save;
    i.onkeydown=(e)=>{if(e.key==='Enter')save();};</script>`;
  prompt.webContents.on('console-message', (_e, _l, message) => {
    if (!message.startsWith('__chatdesk_rename__:')) return;
    const name = message.slice('__chatdesk_rename__:'.length).trim();
    if (name) {
      acct.name = name.slice(0, 30);
      saveAccounts(true);
      refreshAccountBars();
      rebuildMenus();
      const w = windows.get(id);
      if (w && !w.isDestroyed()) {
        w.webContents.executeJavaScript(titlebarScript(acct, locale())).catch(() => {});
      }
    }
    if (!prompt.isDestroyed()) prompt.close();
  });
  prompt.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}
function accountContextMenu(id) {
  const acct = accounts.find((a) => a.id === id);
  if (!acct) return;
  Menu.buildFromTemplate([
    { label: acct.name, enabled: false },
    { type: 'separator' },
    { label: 'Switch to account', click: () => switchAccount(id) },
    { label: 'Rename…', click: () => renameAccount(id) },
    { label: 'Remove account…', enabled: accounts.length > 1, click: () => removeAccount(id) },
  ]).popup({ window: activeWindow() || undefined });
}

// ---------- Update check (GitHub releases; updates are manual) ----------
function semverNewer(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}
function checkForUpdates(manual = false) {
  if (!settings.checkUpdates && !manual) return;
  if (!manual && Date.now() - updateCheckedAt < 6 * 3600 * 1000) return;
  updateCheckedAt = Date.now();
  const req = https.get({
    hostname: 'api.github.com',
    path: '/repos/mistr-kebab/ChatDesk/releases/latest',
    headers: { 'User-Agent': 'ChatDesk', Accept: 'application/vnd.github+json' },
    timeout: 10000,
  }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; if (body.length > 200000) req.destroy(); });
    res.on('end', () => {
      try {
        const data = JSON.parse(body);
        const version = String(data.tag_name || '').replace(/^v/, '');
        if (version && semverNewer(version, app.getVersion())) {
          const isNew = !updateInfo || updateInfo.version !== version;
          updateInfo = { version, url: data.html_url || 'https://github.com/mistr-kebab/ChatDesk/releases' };
          logLine(`update available: ${version}`);
          if (isNew && settings.notifications && Notification.isSupported()) {
            const n = new Notification({ title: 'ChatDesk', body: t().update(version) });
            n.on('click', () => openExternalSafe(updateInfo.url));
            n.show();
          }
        } else {
          updateInfo = null;
        }
        refreshAccountBars();
      } catch (e) { logLine(`update check parse failed: ${e.message}`); }
    });
  });
  req.on('error', (e) => logLine(`update check failed: ${e.message}`));
  req.on('timeout', () => req.destroy());
}

function applyGlobalShortcut() {
  try {
    globalShortcut.unregister('CommandOrControl+Alt+C');
    if (settings.globalShortcut) {
      globalShortcut.register('CommandOrControl+Alt+C', () => {
        const w = activeWindow();
        if (w && w.isVisible() && w.isFocused()) w.hide();
        else showWindow();
      });
    }
  } catch (e) { logLine(`global shortcut failed: ${e.message}`); }
}
function applyAutostart() {
  try {
    app.setLoginItemSettings({
      openAtLogin: !!settings.autostart,
      args: settings.startMinimized ? ['--hidden'] : [],
    });
  } catch (e) { logLine(`autostart failed: ${e.message}`); }
}

async function handleSetting(key, value) {
  if (!(key in DEFAULT_SETTINGS)) return;
  const prevTheme = settings.themeMode;
  const prevLang = settings.language;
  settings = sanitizeSettings({ ...settings, [key]: value });
  saveAccounts(true);
  logLine(`setting ${key}=${JSON.stringify(settings[key])}`);
  if (key === 'autostart' || key === 'startMinimized') applyAutostart();
  if (key === 'globalShortcut') applyGlobalShortcut();
  if (key === 'themeMode' && settings.themeMode !== prevTheme) {
    for (const w of windows.values()) {
      if (!w.isDestroyed()) applyThemeTo(w, true);
    }
  }
  if (key === 'language' && settings.language !== prevLang) {
    // Connect/titlebar strings are baked at injection; reload
    // behind the splash so the new language applies cleanly.
    reloadAccount(activeId);
  }
  refreshAccountBars();
}

function handleAccountBridge(message, sourceId) {
  const m = /^__chatdesk_account__:(switch|add|menu|quit|reload|accent|profile|setting|update-check|update-open|diagnostics|download-dir|notification-click):(.*)$/
    .exec(message || '');
  if (!m) return;
  const [, action, arg] = m;
  if (action === 'switch') switchAccount(arg);
  else if (action === 'add') addAccount();
  else if (action === 'quit') { quitting = true; app.quit(); }
  else if (action === 'reload') reloadAccount(sourceId || activeId);
  else if (action === 'notification-click') { switchAccount(sourceId); showWindow(); }
  else if (action === 'update-check') checkForUpdates(true);
  else if (action === 'update-open' && updateInfo) openExternalSafe(updateInfo.url);
  else if (action === 'diagnostics') {
    const info = [
      `ChatDesk ${app.getVersion()}`,
      `Electron ${process.versions.electron} / Chrome ${process.versions.chrome} / Node ${process.versions.node}`,
      `Platform ${process.platform} ${process.arch}`,
      `Accounts ${accounts.length}, accent ${accentName}, theme ${settings.themeMode}, locale ${locale()}`,
      `Log: ${path.join(app.getPath('userData'), 'chatdesk.log')}`,
    ].join('\n');
    clipboard.writeText(info);
    logLine('diagnostics copied to clipboard');
  } else if (action === 'download-dir') {
    dialog.showOpenDialog(activeWindow() || undefined, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: settings.downloadDir || app.getPath('downloads'),
    }).then(({ canceled, filePaths }) => {
      if (!canceled && filePaths[0]) handleSetting('downloadDir', filePaths[0]);
    }).catch(() => {});
  } else if (action === 'setting') {
    try {
      const { key, value } = JSON.parse(decodeURIComponent(arg));
      handleSetting(key, value);
    } catch { /* malformed */ }
  } else if (action === 'accent') {
    if (ACCENTS[arg] && arg !== accentName) {
      accentName = arg;
      saveAccounts(true);
      refreshAccountBars();
      setProgress(splashValue, splashText);
    }
  } else if (action === 'profile') {
    const acct = accounts.find((a) => a.id === sourceId);
    if (!acct) return;
    try {
      const data = JSON.parse(decodeURIComponent(arg));
      const phone = /^\d{7,15}$/.test(data.phone || '') ? data.phone : acct.phone;
      const avatar = /^https:\/\//.test(data.avatar || '') ? data.avatar : acct.avatar;
      if (phone !== acct.phone || avatar !== acct.avatar) {
        acct.phone = phone;
        acct.avatar = avatar;
        saveAccounts();
        refreshAccountBars();
      }
    } catch { /* ignore */ }
  } else accountContextMenu(arg);
}

function reloadAccount(id) {
  const win = windows.get(id);
  if (!win || win.isDestroyed()) return;
  loaderDone = false;
  win.__chatdeskSplash = true;
  createSplash();
  setProgress(18, t().reloading);
  win.hide();
  win.webContents.reload();
  setTimeout(() => {
    if (win.__chatdeskSplash) { win.__chatdeskSplash = false; finishLoading(); }
  }, 90000);
}
function handleWindowBridge(win, message) {
  const m = /^__chatdesk_window__:(minimize|maximize|close)$/.exec(message || '');
  if (!m || win.isDestroyed()) return;
  if (m[1] === 'minimize') win.minimize();
  else if (m[1] === 'close') win.close();
  else if (win.isMaximized()) win.unmaximize();
  else win.maximize();
}

function themeFile() {
  const light = settings.themeMode === 'light'
    || (settings.themeMode === 'system' && !nativeTheme.shouldUseDarkColors);
  return light ? 'whatsapp-theme-light.css' : 'whatsapp-theme.css';
}
function applyThemeTo(win, force = false) {
  const wa = win.webContents;
  if (wa.isDestroyed()) return;
  const file = themeFile();
  if (!force && wa.__chatdeskThemeFile === file) return;
  try {
    const css = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const prevKey = wa.__chatdeskThemeKey;
    wa.__chatdeskThemeFile = file;
    wa.insertCSS(css).then((key) => {
      wa.__chatdeskThemeKey = key;
      if (prevKey) wa.removeInsertedCSS(prevKey).catch(() => {});
    }).catch(() => { wa.__chatdeskThemeFile = null; });
  } catch { /* cosmetic */ }
}

function validWindowState(ws) {
  if (!ws || typeof ws !== 'object') return null;
  const { x, y, width, height, maximized, zoom } = ws;
  if (![width, height].every((n) => Number.isFinite(n))) return null;
  const w = Math.max(860, Math.min(3840, Math.round(width)));
  const h = Math.max(560, Math.min(2160, Math.round(height)));
  let px = Number.isFinite(x) ? Math.round(x) : undefined;
  let py = Number.isFinite(y) ? Math.round(y) : undefined;
  if (px !== undefined && py !== undefined) {
    const onScreen = screen.getAllDisplays().some((d) => {
      const b = d.workArea;
      return px + 80 > b.x && px < b.x + b.width - 40
        && py >= b.y - 10 && py < b.y + b.height - 40;
    });
    if (!onScreen) { px = undefined; py = undefined; }
  }
  return {
    x: px, y: py, width: w, height: h,
    maximized: !!maximized,
    zoom: Number.isFinite(zoom) ? Math.max(-3, Math.min(3, zoom)) : 0,
  };
}

function createAccountWindow(account, { splashScreen = false } = {}) {
  setupSession(partitionFor(account.id));
  const ws = validWindowState(account.windowState)
    || { width: 1280, height: 820, maximized: false, zoom: 0 };
  let currentZoom = ws.zoom || 0;
  const win = new BrowserWindow({
    width: ws.width,
    height: ws.height,
    x: ws.x,
    y: ws.y,
    minWidth: 860,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: themeFile().includes('light') ? '#f0f2f5' : '#0a0a0d',
    autoHideMenuBar: true,
    title: 'ChatDesk',
    icon: loadAppIcon(),
    webPreferences: {
      partition: partitionFor(account.id),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  win.__chatdeskWantMaximized = !!ws.maximized; // applied on reveal, not while hidden
  windows.set(account.id, win);
  lastActiveAt.set(account.id, Date.now());
  win.__chatdeskSplash = splashScreen;
  const wa = win.webContents;
  handleShortcuts(wa);

  const saveWindowState = () => {
    if (win.isDestroyed()) return;
    const bounds = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    account.windowState = {
      ...bounds,
      maximized: win.isMaximized(),
      zoom: wa.isDestroyed() ? currentZoom : wa.getZoomLevel(),
    };
    saveAccounts();
  };
  let stateTimer = null;
  const queueSaveState = () => {
    if (stateTimer) clearTimeout(stateTimer);
    stateTimer = setTimeout(saveWindowState, 500);
  };
  win.on('resize', queueSaveState);
  win.on('move', queueSaveState);
  win.on('maximize', queueSaveState);
  win.on('unmaximize', queueSaveState);
  wa.on('zoom-changed', () => {
    if (!wa.isDestroyed()) currentZoom = wa.getZoomLevel();
    queueSaveState();
  });

  win.on('focus', () => {
    lastActiveAt.set(account.id, Date.now());
    if (!wa.isDestroyed()) wa.focus();
  });
  win.on('close', (e) => {
    saveWindowState();
    saveAccounts(true);
    if (!quitting && settings.closeToTray) { e.preventDefault(); win.hide(); }
    else if (!quitting) { quitting = true; app.quit(); }
  });
  win.on('closed', () => {
    if (windows.get(account.id) === win) windows.delete(account.id);
  });
  wa.on('console-message', (_e, _level, message) => {
    handleAccountBridge(message, account.id);
    handleWindowBridge(win, message);
  });
  const sendMaximized = () => {
    if (!wa.isDestroyed()) {
      wa.executeJavaScript(
        `window.__chatdeskSetMaximized && window.__chatdeskSetMaximized(${win.isMaximized()});`,
      ).catch(() => {});
    }
  };
  win.on('maximize', sendMaximized);
  win.on('unmaximize', sendMaximized);

  // Inject each script once per document. Flags reset on main-frame
  // navigation; the scripts also self-guard.
  const injectOnce = (flag, script) => {
    if (wa[flag] || wa.isDestroyed()) return;
    wa[flag] = true;
    wa.executeJavaScript(script).catch(() => { wa[flag] = false; });
  };
  const applyAll = () => {
    applyThemeTo(win);
    injectOnce('__chatdeskDividerInjected', DIVIDER_SCRIPT);
    refreshAccountBars(account.id);
    injectOnce('__chatdeskTitlebarInjected', titlebarScript(account, locale()));
    injectOnce('__chatdeskConnectInjected', connectScript(locale()));
    injectOnce('__chatdeskBrowserControlInjected', BROWSER_CONTROL_SCRIPT);
  };
  wa.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
    if (!isMainFrame || isInPlace) return;
    wa.__chatdeskDividerInjected = false;
    wa.__chatdeskSettingsInjected = false;
    wa.__chatdeskTitlebarInjected = false;
    wa.__chatdeskConnectInjected = false;
    wa.__chatdeskBrowserControlInjected = false;
    wa.__chatdeskThemeFile = null;
    wa.__chatdeskThemeKey = null;
  });
  // Navigation guard: the account window stays on WhatsApp Web.
  wa.on('will-navigate', (e, url) => {
    if (!isWhatsAppUrl(url)) {
      e.preventDefault();
      openExternalSafe(url);
    }
  });
  wa.on('will-attach-webview', (e) => e.preventDefault());

  let poll = null;
  let retryDelay = 2500;
  let retryTimer = null;
  wa.on('did-start-loading', () => {
    win.__chatdeskReady = false;
    if (win.__chatdeskSplash) setProgress(24, t().connecting);
  });
  wa.on('dom-ready', () => {
    if (currentZoom) { try { wa.setZoomLevel(currentZoom); } catch { /* ignore */ } }
    applyAll();
    if (win.__chatdeskSplash) setProgress(58, t().loadingChats);
    const started = Date.now();
    if (poll) clearInterval(poll);
    poll = setInterval(async () => {
      let ready = false;
      try {
        ready = await wa.executeJavaScript(`(() => {
          const visible = (el) => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return r.width > 0 && r.height > 0
              && cs.display !== 'none' && cs.visibility !== 'hidden'
              && Number(cs.opacity) !== 0;
          };
          // WhatsApp keeps chat-list nodes in the DOM behind its
          // native startup screen; presence alone revealed the main
          // window (gear + native logo) while chats still loaded.
          const startup = document.querySelector(
            '#wa_web_initial_startup,#initial_startup,#startup');
          if (visible(startup)) return false;
          const chatList = document.querySelector(
            '[aria-label="Chat list"],[data-testid="chat-list"]');
          if (visible(chatList)) return true;
          const qr = document.querySelector('#cd-qr-img');
          return !!document.querySelector('#chatdesk-connect.cd-open')
            && visible(qr) && qr.style.display === 'block';
        })()`);
      } catch { /* not ready */ }
      if (!ready && Date.now() - started <= 90000) return;
      clearInterval(poll);
      win.__chatdeskReady = true;
      retryDelay = 2500;
      applyAll();
      if (win.__chatdeskSplash) {
        win.__chatdeskSplash = false;
        finishLoading();
      } else if (win.__chatdeskPendingShow && activeId === account.id) {
        revealAccountWindow(account.id);
      } else if (!loaderDone && account.id === activeId) {
        loaderDone = true; // start-minimized: ready, stay in tray
      }
    }, 500);
  });
  wa.on('did-finish-load', () => {
    retryDelay = 2500;
    applyAll();
    if (win.__chatdeskSplash) setProgress(82, t().almost);
  });
  wa.on('did-fail-load', (_e, errorCode, _desc, _url, isMainFrame) => {
    if (errorCode === -3 || !isMainFrame) return;
    logLine(`load failed (${account.id}) code=${errorCode}, retry in ${retryDelay}ms`);
    if (win.__chatdeskSplash) {
      setProgress(24, errorCode === -106 ? t().offline : t().retrying);
    }
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (!wa.isDestroyed() && !quitting) wa.reload();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000); // backoff, cap 60s
  });
  wa.on('render-process-gone', (_e, details) => {
    logLine(`renderer gone (${account.id}): ${details.reason}`);
    if (quitting || details.reason === 'clean-exit') return;
    setTimeout(() => {
      if (!win.isDestroyed() && !wa.isDestroyed()) wa.reload();
    }, 1000);
  });
  wa.on('unresponsive', () => logLine(`renderer unresponsive (${account.id})`));
  wa.on('page-title-updated', (_e, title) => {
    const m = /\((\d+)\)/.exec(title || '');
    const count = m ? Number(m[1]) : 0;
    const changed = unread.get(account.id) !== count;
    unread.set(account.id, count);
    if (!win.isDestroyed()) {
      win.setTitle(count ? `(${count}) ChatDesk — ${account.name}` : `ChatDesk — ${account.name}`);
    }
    if (changed) { refreshBadge(); refreshAccountBars(); rebuildMenus(); }
  });
  wa.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  wa.on('context-menu', (_e, params) => {
    const flags = params.editFlags || {};
    const items = [];
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions || []) {
        items.push({ label: s, click: () => wa.replaceMisspelling(s) });
      }
      if (items.length) items.push({ type: 'separator' });
    }
    if (params.linkURL) {
      items.push(
        { label: 'Open link', click: () => openExternalSafe(params.linkURL) },
        { label: 'Copy link', click: () => clipboard.writeText(params.linkURL) },
        { type: 'separator' },
      );
    }
    items.push(
      { label: 'Cut', accelerator: 'CmdOrCtrl+X', enabled: !!flags.canCut, click: () => wa.cut() },
      { label: 'Copy', accelerator: 'CmdOrCtrl+C', enabled: !!flags.canCopy, click: () => wa.copy() },
      { label: 'Paste', accelerator: 'CmdOrCtrl+V', enabled: !!flags.canPaste, click: () => wa.paste() },
      { type: 'separator' },
      { label: 'Select All', accelerator: 'CmdOrCtrl+A', enabled: !!flags.canSelectAll, click: () => wa.selectAll() },
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  // Browser-control takeover view lives in a subframe; expand its
  // viewport to fill the pane (script self-guards on takeover text).
  const seenFrames = new Set();
  const frameTimer = setInterval(() => {
    if (wa.isDestroyed()) { clearInterval(frameTimer); return; }
    let frames = [];
    try { frames = wa.mainFrame.framesInSubtree; } catch { return; }
    for (const frame of frames) {
      if (frame === wa.mainFrame) continue;
      const url = frame.url || '';
      if (!url || url.startsWith('about:') || url.startsWith('data:')) continue;
      if (!seenFrames.has(url)) {
        seenFrames.add(url);
        try {
          const u = new URL(url);
          logLine('subframe: ' + u.origin + u.pathname);
        } catch { /* ignore */ }
      }
      frame.executeJavaScript(FRAME_EXPAND_SCRIPT).catch(() => {});
    }
  }, 1500);
  win.on('closed', () => clearInterval(frameTimer));

  wa.loadURL('https://web.whatsapp.com/', { userAgent: CHROME_UA });
  return win;
}

function createSplash() {
  if (splash && !splash.isDestroyed()) { bringToFront(splash, true); return; }
  const acct = accounts.find((a) => a.id === activeId) || accounts[0];
  const ws = (acct && validWindowState(acct.windowState))
    || { width: 1280, height: 820 };
  splash = new BrowserWindow({
    width: ws.width, height: ws.height, x: ws.x, y: ws.y,
    minWidth: 860, minHeight: 560,
    frame: false, resizable: false, center: ws.x === undefined,
    show: false, alwaysOnTop: true,
    backgroundColor: '#111114', title: 'ChatDesk', icon: loadAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  if (ws.maximized) splash.maximize();
  let shown = false;
  const show = () => {
    if (shown || !splash || splash.isDestroyed()) return;
    shown = true;
    bringToFront(splash, true);
    logLine('splash shown');
  };
  splash.once('ready-to-show', show);
  setTimeout(show, 700); // never leave a blank/invisible startup
  splash.webContents.on('did-finish-load', () => setProgress(splashValue, splashText));
  splash.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

function rebuildMenus() {
  const accountItems = accounts.map((a) => ({
    label: `${a.name}${unread.get(a.id) ? ` (${unread.get(a.id)})` : ''}`,
    type: 'radio',
    checked: a.id === activeId,
    click: () => switchAccount(a.id),
  }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Accounts',
      submenu: [
        ...accountItems,
        { type: 'separator' },
        { label: 'Add account (Ctrl+Shift+A)', click: addAccount },
        { label: 'Rename active account…', click: () => renameAccount(activeId) },
        {
          label: 'Remove active account…',
          enabled: accounts.length > 1,
          click: () => removeAccount(activeId),
        },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { type: 'separator' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Reload ChatDesk', accelerator: 'CmdOrCtrl+R', click: () => reloadAccount(activeId) },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ],
    },
  ]));
  if (tray) {
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open ChatDesk', click: showWindow },
      { type: 'separator' },
      ...accounts.map((a) => ({
        label: `${a.name}${unread.get(a.id) ? ` (${unread.get(a.id)})` : ''}`,
        type: 'radio',
        checked: a.id === activeId,
        click: () => { switchAccount(a.id); showWindow(); },
      })),
      { label: 'Add account', click: () => { addAccount(); showWindow(); } },
      { type: 'separator' },
      ...(updateInfo ? [{
        label: t().update(updateInfo.version),
        click: () => openExternalSafe(updateInfo.url),
      }, { type: 'separator' }] : []),
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
  }
}
function createTray() {
  tray = new Tray(loadAppIcon(22));
  tray.setToolTip('ChatDesk');
  tray.on('click', () => {
    const w = activeWindow();
    if (w && w.isVisible()) w.hide(); else showWindow();
  });
  rebuildMenus();
}

// Hibernate inactive, hidden accounts to free RAM. Their session
// persists; switching back recreates the window (QR stays linked).
// Trade-off: hibernated accounts don't receive live notifications
// until reopened — configurable in settings (0 = never).
function hibernateSweep() {
  if (!settings.hibernateMinutes) return;
  const cutoff = Date.now() - settings.hibernateMinutes * 60000;
  for (const [id, w] of [...windows]) {
    if (id === activeId || w.isDestroyed() || w.isVisible()) continue;
    if ((lastActiveAt.get(id) || 0) > cutoff) continue;
    logLine(`hibernating account ${id}`);
    w.destroy();
    windows.delete(id);
  }
  refreshAccountBars();
}

app.whenReady().then(() => {
  session.defaultSession.setUserAgent(CHROME_UA);
  loadAccounts();
  // startMinimized is an autostart preference: only the autostart
  // entry passes --hidden. Manual launch always shows splash+window.
  const startHidden = process.argv.includes('--hidden');
  if (startHidden) settings.startMinimized = true;
  logLine(`ChatDesk ${app.getVersion()} started (${accounts.length} account(s))`);
  if (!startHidden) createSplash();
  const active = accounts.find((a) => a.id === activeId) || accounts[0];
  createAccountWindow(active, { splashScreen: !startHidden });
  rebuildMenus();
  try { createTray(); } catch { /* tray optional */ }
  applyGlobalShortcut();
  applyAutostart();
  setTimeout(() => checkForUpdates(false), 8000);
  setInterval(() => checkForUpdates(false), 6 * 3600 * 1000);
  setInterval(hibernateSweep, 60000);
  nativeTheme.on('updated', () => {
    if (settings.themeMode !== 'system') return;
    for (const w of windows.values()) if (!w.isDestroyed()) applyThemeTo(w, true);
  });
  app.on('activate', showWindow);
});

app.on('before-quit', () => {
  quitting = true;
  saveAccounts(true);
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
});
app.on('window-all-closed', () => { /* keep running in tray */ });
