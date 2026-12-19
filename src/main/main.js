const { app, BrowserWindow, shell, Menu, Tray, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { healSessionEnv } = require('./env');
const { ACCENTS } = require('./accents');
const { loadAppIcon } = require('./icon');
const { DIVIDER_SCRIPT } = require('./injected/divider');
const { ACCOUNT_SCRIPT } = require('./injected/settings');
const { titlebarScript } = require('./injected/titlebar');
const { connectScript } = require('./injected/connect');

// Restore desktop-session env / bypass dead ibus before any
// window or IM context is created (see env.js).
healSessionEnv();


// WhatsApp Web rejects Electron user agents ("works with Chrome 100+").
// Present as the Chrome version Electron ships with.
const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let tray;
// Account switcher (v0.1.9): one top-level BrowserWindow per
// account, each with its own persistent session partition. Only
// the active account's window is visible. Top-level windows only
// (no webview/WebContentsView child) — child views swallowed
// physical keyboard input on Linux, see note at handleShortcuts.
// Account 1 keeps the original 'persist:chatdesk' partition, so
// the existing login/QR session carries over untouched.
const windows = new Map(); // account id -> BrowserWindow
const unread = new Map(); // account id -> unread count
let accounts = [{ id: 'main', name: 'Account 1' }];
let activeId = 'main';
let splash; // small loading window, closed once WhatsApp is ready
let accentName = 'Purple';
let splashValue = 18;
let splashText = 'Connecting\u2026';
let quitting = false;
let loaderDone = false;
// Set while we re-send a trusted Escape into WhatsApp, so the
// before-input-event handler lets that one through to the page.
let resendingEscape = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function activeWindow() {
  const w = windows.get(activeId);
  return w && !w.isDestroyed() ? w : null;
}

function focusWhatsApp() {
  const w = activeWindow();
  if (w && !w.webContents.isDestroyed()) w.webContents.focus();
}

function showWindow() {
  const w = activeWindow();
  if (!w) return;
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
  focusWhatsApp();
}

// Reveal an account window once its page is actually ready
// (chat list, or connect overlay with a QR code) so WhatsApp's
// native login/loading screen never flashes. Until then the
// previous account (or the splash) stays on screen.
function revealAccountWindow(id) {
  const target = windows.get(id);
  if (!target || target.isDestroyed()) return;
  target.__chatdeskPendingShow = false;
  for (const [wid, w] of windows) {
    if (wid !== id && !w.isDestroyed() && w.isVisible()) w.hide();
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  target.webContents.focus();
}

app.on('second-instance', showWindow);

// WhatsApp Web natively closes the open chat on Escape, but only when
// focus is not trapped in the message box / search field. Intercept
// Escape, blur whatever is focused, then re-send a real (trusted)
// Escape so WhatsApp's own handler closes the chat, panel or search
// exactly like the desktop app.
async function closeChatWithEscape(contents) {
  try {
    await contents.executeJavaScript(
      'if (document.activeElement && document.activeElement.blur) document.activeElement.blur();',
    );
  } catch { /* page may still be loading; send Escape anyway */ }
  resendingEscape = true;
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  resendingEscape = false;
}

// NOTE v0.1.3: WhatsApp loads directly in the one BrowserWindow,
// like every known-working WhatsApp wrapper (ZapZap etc.). Both the
// old <webview> shell (v0.1.1) and a WebContentsView child of a
// BrowserWindow (v0.1.2) swallowed physical keyboard input on
// Linux: caret showed in the message box, typing / Ctrl+V image
// paste did nothing, only synthetic CDP input worked. A
// BrowserWindow has its own webContents (the about:blank shell)
// competing with the child view for keyboard focus, and clicks
// don't reliably transfer it. No child views = no focus fight.
// Edit shortcuts are NOT intercepted; Chromium + the Edit menu
// roles handle Ctrl+C/V/X/A natively, incl. image paste.
// Only Escape is intercepted, for close-chat behaviour.
function handleShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    if (key === 'escape' && !resendingEscape) {
      event.preventDefault();
      closeChatWithEscape(contents);
      return;
    }
    // Account switcher: Ctrl+1..9 jump, Ctrl+Tab cycles,
    // Ctrl+Shift+A adds an account.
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
  showWindow();
}


// ---------- Accounts ----------

function accountsFile() {
  return path.join(app.getPath('userData'), 'accounts.json');
}

function loadAccounts() {
  try {
    const data = JSON.parse(fs.readFileSync(accountsFile(), 'utf8'));
    if (Array.isArray(data.accounts) && data.accounts.length
        && data.accounts.every((a) => a && a.id && a.name)) {
      accounts = data.accounts;
      activeId = accounts.some((a) => a.id === data.activeId)
        ? data.activeId : accounts[0].id;
      if (ACCENTS[data.accent]) accentName = data.accent;
    }
  } catch { /* first run: defaults above */ }
}

function saveAccounts() {
  try {
    fs.writeFileSync(accountsFile(),
      JSON.stringify({ accounts, activeId, accent: accentName }, null, 2));
  } catch { /* persistence is best-effort */ }
}

function partitionFor(id) {
  // Account 1 keeps the pre-switcher partition: existing login stays.
  return id === 'main' ? 'persist:chatdesk' : `persist:chatdesk-${id}`;
}

function setupSession(partition) {
  const s = session.fromPartition(partition);
  s.setUserAgent(CHROME_UA);
  const allowed = new Set([
    'clipboard-read', 'clipboard-sanitized-write', 'media',
    'notifications', 'fullscreen', 'pointerLock',
  ]);
  const isWhatsApp = (url) => {
    try { return new URL(url).hostname === 'web.whatsapp.com'; } catch { return false; }
  };
  s.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed.has(permission) && isWhatsApp(contents.getURL()));
  });
  s.setPermissionCheckHandler((contents, permission, requestingOrigin) => (
    allowed.has(permission) && isWhatsApp(requestingOrigin || (contents && contents.getURL()) || '')
  ));
  return s;
}


function accountState() {
  return {
    activeId,
    accounts: accounts.map((a) => ({
      id: a.id, name: a.name, unread: unread.get(a.id) || 0,
      phone: a.phone || '', avatar: a.avatar || '',
    })),
  };
}

function refreshAccountBars() {
  const state = JSON.stringify(accountState());
  for (const w of windows.values()) {
    if (w.isDestroyed() || w.webContents.isDestroyed()) continue;
    w.webContents.executeJavaScript(
      `${ACCOUNT_SCRIPT}\nwindow.__chatdeskSetAccounts(${state});`
      + `\nwindow.__chatdeskSetAccent && window.__chatdeskSetAccent(${JSON.stringify(accentName)});`,
    ).catch(() => {});
  }
}

function refreshBadge() {
  const total = [...unread.values()].reduce((n, c) => n + c, 0);
  if (app.setBadgeCount) app.setBadgeCount(total);
  if (tray) tray.setToolTip(total ? `ChatDesk (${total} unread)` : 'ChatDesk');
}

function switchAccount(id) {
  if (!accounts.some((a) => a.id === id)) return;
  activeId = id;
  saveAccounts();
  let target = windows.get(id);
  if (!target || target.isDestroyed()) {
    target = createAccountWindow(accounts.find((a) => a.id === id));
  }
  if (target.__chatdeskReady) {
    revealAccountWindow(id);
  } else {
    // New/still-loading account: keep the current window (or
    // splash) up; createAccountWindow's readiness poll reveals
    // this one once chats or the connect QR are on screen.
    target.__chatdeskPendingShow = true;
  }
  refreshAccountBars();
  rebuildMenus();
}

function addAccount() {
  const id = `acct-${Date.now().toString(36)}`;
  let n = accounts.length + 1;
  while (accounts.some((a) => a.name === `Account ${n}`)) n += 1;
  accounts.push({ id, name: `Account ${n}` });
  saveAccounts();
  switchAccount(id); // creates the window; QR scan for the new account
}

async function removeAccount(id) {
  if (accounts.length <= 1) return;
  const acct = accounts.find((a) => a.id === id);
  if (!acct) return;
  const { dialog } = require('electron');
  const { response } = await dialog.showMessageBox(activeWindow() || undefined, {
    type: 'warning',
    buttons: ['Remove account', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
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
  try {
    await session.fromPartition(partitionFor(id)).clearStorageData();
  } catch { /* session may already be gone */ }
  if (activeId === id) activeId = accounts[0].id;
  saveAccounts();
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
    <style>body{background:#111114;color:#e9edef;font-family:sans-serif;
    margin:20px}label{font-size:13px;color:#aebac1}
    input{width:100%;box-sizing:border-box;margin:8px 0 14px;padding:9px;
    background:#1d2027;border:1px solid #2a2f36;border-radius:6px;
    color:#e9edef;font-size:14px;outline:none}
    input:focus{border-color:#8b5cf6}
    button{background:#8b5cf6;color:#fff;border:0;border-radius:6px;
    padding:8px 16px;font-size:13px;cursor:pointer;float:right}</style>
    <label>Account name</label>
    <input id="n" maxlength="30" value="${acct.name.replace(/"/g, '&quot;')}">
    <button id="s">Save</button>
    <script>
      const i = document.getElementById('n'); i.focus(); i.select();
      const save = () => console.log('__chatdesk_rename__:' + i.value);
      document.getElementById('s').onclick = save;
      i.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    </script>`;
  prompt.webContents.on('console-message', (_e, _level, message) => {
    if (!message.startsWith('__chatdesk_rename__:')) return;
    const name = message.slice('__chatdesk_rename__:'.length).trim();
    if (name) {
      acct.name = name.slice(0, 30);
      saveAccounts();
      refreshAccountBars();
      rebuildMenus();
      const w = windows.get(id);
      if (w && !w.isDestroyed()) {
        w.webContents.executeJavaScript(titlebarScript(acct)).catch(() => {});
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
    {
      label: 'Remove account…',
      enabled: accounts.length > 1,
      click: () => removeAccount(id),
    },
  ]).popup({ window: activeWindow() || undefined });
}

function handleAccountBridge(message, sourceId) {
  const m = /^__chatdesk_account__:(switch|add|menu|quit|reload|accent|profile):(.*)$/
    .exec(message || '');
  if (!m) return;
  if (m[1] === 'switch') switchAccount(m[2]);
  else if (m[1] === 'add') addAccount();
  else if (m[1] === 'quit') { quitting = true; app.quit(); }
  else if (m[1] === 'reload') reloadAccount(sourceId || activeId);
  else if (m[1] === 'accent') {
    if (ACCENTS[m[2]] && m[2] !== accentName) {
      accentName = m[2];
      saveAccounts();
      refreshAccountBars();
      setProgress(splashValue, splashText);
    }
  } else if (m[1] === 'profile') {
    const acct = accounts.find((a) => a.id === sourceId);
    if (!acct) return;
    try {
      const data = JSON.parse(decodeURIComponent(m[2]));
      const phone = /^\d{7,15}$/.test(data.phone || '') ? data.phone : acct.phone;
      const avatar = /^https:\/\//.test(data.avatar || '') ? data.avatar : acct.avatar;
      if (phone !== acct.phone || avatar !== acct.avatar) {
        acct.phone = phone;
        acct.avatar = avatar;
        saveAccounts();
        refreshAccountBars();
      }
    } catch { /* malformed profile report; ignore */ }
  } else accountContextMenu(m[2]);
}

// Reload behind the custom ChatDesk loading screen instead of
// WhatsApp's own logo screen: hide the account window, show the
// themed splash, reload, reveal once chats are back.
function reloadAccount(id) {
  const win = windows.get(id);
  if (!win || win.isDestroyed()) return;
  loaderDone = false;
  win.__chatdeskSplash = true;
  createSplash();
  setProgress(18, 'Reloading ChatDesk\u2026');
  win.hide();
  win.webContents.reload();
  setTimeout(() => {
    if (win.__chatdeskSplash) { win.__chatdeskSplash = false; finishLoading(); }
  }, 30000);
}


function handleWindowBridge(win, message) {
  const m = /^__chatdesk_window__:(minimize|maximize|close)$/.exec(message || '');
  if (!m || win.isDestroyed()) return;
  if (m[1] === 'minimize') win.minimize();
  else if (m[1] === 'close') win.close(); // hides to tray unless quitting
  else if (win.isMaximized()) win.unmaximize();
  else win.maximize();
}

function createAccountWindow(account, { splashScreen = false } = {}) {
  setupSession(partitionFor(account.id));
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    show: false,
    frame: false,
    backgroundColor: '#0a0a0d',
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
  windows.set(account.id, win);
  win.__chatdeskSplash = splashScreen;
  const wa = win.webContents;
  handleShortcuts(wa);
  win.on('focus', () => { if (!wa.isDestroyed()) wa.focus(); });
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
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

  const applyTheme = () => {
    try {
      const css = fs.readFileSync(path.join(__dirname, 'whatsapp-theme.css'), 'utf8');
      wa.insertCSS(css).catch(() => {});
    } catch { /* theme is cosmetic; never block WhatsApp */ }
  };
  const applyDivider = () => {
    wa.executeJavaScript(DIVIDER_SCRIPT).catch(() => {});
  };
  const applyAccounts = () => refreshAccountBars();
  const applyTitlebar = () => {
    wa.executeJavaScript(titlebarScript(account)).then(sendMaximized).catch(() => {});
  };
  const applyConnect = () => {
    wa.executeJavaScript(connectScript()).catch(() => {});
  };

  let poll = null;
  wa.on('did-start-loading', () => {
    win.__chatdeskReady = false;
    if (win.__chatdeskSplash) setProgress(24, 'Connecting…');
  });
  wa.on('dom-ready', () => {
    applyTheme();
    applyDivider();
    applyAccounts();
    applyTitlebar();
    applyConnect();
    if (win.__chatdeskSplash) setProgress(58, 'Loading your chats…');
    const started = Date.now();
    if (poll) clearInterval(poll);
    poll = setInterval(async () => {
      let ready = false;
      try {
        // Ready = chats on screen, or our connect overlay up
        // WITH a QR code copied in. A bare native QR canvas /
        // WhatsApp logo screen does not count, so the splash or
        // previous account stays up instead of flashing native.
        ready = await wa.executeJavaScript(
          '!!(document.querySelector(\'[aria-label="Chat list"]\')'
          + ' || document.querySelector(\'[data-testid="chat-list"]\')'
          + ' || (document.querySelector(\'#chatdesk-connect.cd-open\')'
          + ' && document.querySelector(\'#cd-qr-img\')'
          + ' && document.querySelector(\'#cd-qr-img\').style.display === \'block\'))',
        );
      } catch { /* page not ready yet */ }
      if (!ready && Date.now() - started <= 30000) return;
      clearInterval(poll);
      win.__chatdeskReady = true;
      applyDivider();
      applyAccounts();
      applyConnect();
      if (win.__chatdeskSplash) {
        win.__chatdeskSplash = false;
        finishLoading();
      } else if (win.__chatdeskPendingShow && activeId === account.id) {
        revealAccountWindow(account.id);
      }
    }, 300);
  });
  wa.on('did-navigate', () => { applyTheme(); applyDivider(); applyAccounts(); applyTitlebar(); applyConnect(); });
  wa.on('did-finish-load', () => {
    applyTheme(); applyDivider(); applyAccounts(); applyTitlebar(); applyConnect();
    if (win.__chatdeskSplash) setProgress(82, 'Almost there…');
  });
  wa.on('did-fail-load', (_e, errorCode) => {
    if (errorCode === -3) return;
    if (win.__chatdeskSplash) setProgress(24, 'Connection hiccup — retrying…');
    setTimeout(() => { if (!wa.isDestroyed()) wa.reload(); }, 2500);
  });
  wa.on('page-title-updated', (_e, title) => {
    const m = /\((\d+)\)/.exec(title || '');
    const count = m ? Number(m[1]) : 0;
    unread.set(account.id, count);
    refreshBadge();
    refreshAccountBars();
    if (!win.isDestroyed()) {
      win.setTitle(count ? `(${count}) ChatDesk — ${account.name}` : `ChatDesk — ${account.name}`);
    }
  });
  wa.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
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
    items.push(
      { label: 'Cut', accelerator: 'CmdOrCtrl+X', enabled: !!flags.canCut, click: () => wa.cut() },
      { label: 'Copy', accelerator: 'CmdOrCtrl+C', enabled: !!flags.canCopy, click: () => wa.copy() },
      { label: 'Paste', accelerator: 'CmdOrCtrl+V', enabled: !!flags.canPaste, click: () => wa.paste() },
      { type: 'separator' },
      { label: 'Select All', accelerator: 'CmdOrCtrl+A', enabled: !!flags.canSelectAll, click: () => wa.selectAll() },
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  wa.loadURL('https://web.whatsapp.com/', { userAgent: CHROME_UA });
  return win;
}

function createSplash() {
  if (splash && !splash.isDestroyed()) { splash.show(); splash.focus(); return; }
  splash = new BrowserWindow({
    width: 340,
    height: 260,
    frame: false,
    resizable: false,
    center: true,
    backgroundColor: '#111114',
    title: 'ChatDesk',
    icon: loadAppIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splash.webContents.on('did-finish-load', () => {
    setProgress(splashValue, splashText);
  });
  splash.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}


function rebuildMenus() {
  const accountItems = accounts.map((a, i) => ({
    label: `${a.name}${unread.get(a.id) ? ` (${unread.get(a.id)})` : ''}`,
    type: 'radio',
    checked: a.id === activeId,
    click: () => switchAccount(a.id),
  }));
  // Real Edit menu (hidden until Alt): its roles register the
  // Ctrl+C/V/X/A accelerators natively. Menu.setApplicationMenu(null)
  // in earlier versions left edit shortcuts to chance on Linux.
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
        {
          label: 'Reload ChatDesk',
          accelerator: 'CmdOrCtrl+R',
          click: () => reloadAccount(activeId),
        },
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
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
  }
}

function createTray() {
  const img = loadAppIcon(22);
  tray = new Tray(img);
  tray.setToolTip('ChatDesk');
  tray.on('click', () => {
    const w = activeWindow();
    if (w && w.isVisible()) w.hide(); else showWindow();
  });
  rebuildMenus();
}

app.whenReady().then(() => {
  session.defaultSession.setUserAgent(CHROME_UA);
  loadAccounts();
  createSplash();
  const active = accounts.find((a) => a.id === activeId) || accounts[0];
  createAccountWindow(active, { splashScreen: true });
  rebuildMenus();
  try { createTray(); } catch { /* tray is optional */ }
  app.on('activate', showWindow);
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in tray */ });
