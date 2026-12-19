const { app, BrowserWindow, shell, Menu, Tray, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Session-env self-heal (v0.1.4). If ChatDesk is started outside the
// desktop session (SSH, script, minimal launcher), DBUS_SESSION_BUS_
// ADDRESS / XDG_RUNTIME_DIR / XMODIFIERS are missing, GTK's ibus IM
// module cannot connect ("IBUS-WARNING: Unable to connect to ibus")
// and physical keyboard input + Ctrl+V are swallowed even though the
// caret shows in the message box. Restore the standard session values
// before any window/IM context is created. No-op when launched
// normally from the desktop, where these are already set.
if (process.platform === 'linux') {
  try {
    if (!process.env.XDG_RUNTIME_DIR && typeof process.getuid === 'function') {
      const runtime = `/run/user/${process.getuid()}`;
      if (fs.existsSync(runtime)) process.env.XDG_RUNTIME_DIR = runtime;
    }
    if (!process.env.DBUS_SESSION_BUS_ADDRESS && process.env.XDG_RUNTIME_DIR) {
      const bus = path.join(process.env.XDG_RUNTIME_DIR, 'bus');
      if (fs.existsSync(bus)) {
        process.env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${bus}`;
      }
    }
    if (!process.env.XMODIFIERS) process.env.XMODIFIERS = '@im=ibus';
    if (!process.env.HOME) process.env.HOME = os.homedir();
    // Dead-ibus bypass: the ibus daemon's socket lives in
    // ~/.cache/ibus/ — if that was deleted (cache cleanup) while the
    // daemon kept running, its address file points at a socket that
    // no longer exists, GTK's ibus IM module fails to connect and
    // swallows all physical keyboard input. Detect that and fall
    // back to GTK's built-in simple IM context, which types fine.
    if (!process.env.GTK_IM_MODULE) {
      let ibusSocket = null;
      const addr = process.env.IBUS_ADDRESS || '';
      const m = /unix:path=([^,]+)/.exec(addr);
      if (m) ibusSocket = m[1];
      if (!ibusSocket) {
        const displayNum = (process.env.DISPLAY || ':0').split(':').pop().split('.')[0];
        const busDir = path.join(os.homedir(), '.config', 'ibus', 'bus');
        try {
          for (const f of fs.readdirSync(busDir)) {
            if (!f.endsWith(`-unix-${displayNum}`)) continue;
            const text = fs.readFileSync(path.join(busDir, f), 'utf8');
            const mm = /IBUS_ADDRESS=unix:path=([^,\n]+)/.exec(text);
            if (mm) ibusSocket = mm[1];
          }
        } catch { /* no ibus config; leave GTK default */ }
      }
      if (ibusSocket && !fs.existsSync(ibusSocket)) {
        process.env.GTK_IM_MODULE = 'gtk-im-context-simple';
      }
    }
  } catch { /* env repair is best-effort; never block startup */ }
}

// WhatsApp Web rejects Electron user agents ("works with Chrome 100+").
// Present as the Chrome version Electron ships with.
const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let win;
let tray;
let splash; // small loading window, closed once WhatsApp is ready
let quitting = false;
let loaderDone = false;
// Set while we re-send a trusted Escape into WhatsApp, so the
// before-input-event handler lets that one through to the page.
let resendingEscape = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function focusWhatsApp() {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.focus();
  }
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  focusWhatsApp();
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
    if ((input.key || '').toLowerCase() === 'escape' && !resendingEscape) {
      event.preventDefault();
      closeChatWithEscape(contents);
    }
  });
}

// Draggable divider between chat list (left) and conversation
// (right). Injected into WhatsApp Web.
//
// v0.1.6 rewrite, based on the actual WhatsApp DOM (inspected via
// CDP): .two is the flex row; its children are the icon rail, an
// absolute background/border layer (two columns, left one flex
// 0 0 30% with a 1px border-left — that border is the stray line
// at the original boundary), the pane column (parent of #side),
// and the conversation column. Earlier versions guessed the pane
// by climbing from the chat list and sometimes matched an inner
// container inside #pane-side, pinning it at a stale width (e.g.
// 701px) while the real pane shrank — rows/badge/E2E footer stayed
// at the old width and got clipped, and dragging left appeared to
// do nothing. Now: target the known columns only, never force
// widths on inner children, resize the background layer with the
// pane so its border tracks the boundary, and clean up any stale
// !important inline styles earlier versions left behind.
const DIVIDER_SCRIPT = `
(() => {
  if (window.__chatdeskDividerV4) return;
  window.__chatdeskDividerV4 = true;
  const old = document.getElementById('chatdesk-divider');
  if (old) old.remove();
  const KEY = 'chatdesk-pane-width-v2';
  const MIN = 260, MAX = 760;
  let width = parseInt(localStorage.getItem(KEY) || '', 10);
  if (!width || width < MIN || width > MAX) width = null;

  // Remove stale !important inline styles from earlier divider
  // versions (WhatsApp itself does not use inline !important here).
  const OUR_PROPS = ['flex', 'width', 'min-width', 'max-width', 'overflow',
    'box-sizing', 'display', 'flex-direction', 'margin-left'];
  document.querySelectorAll('[style*="!important"]').forEach((el) => {
    for (const prop of OUR_PROPS) {
      if (el.style.getPropertyPriority(prop) === 'important') {
        el.style.removeProperty(prop);
      }
    }
  });

  function findColumns() {
    const side = document.getElementById('side');
    if (!side || !side.parentElement) return null;
    const pane = side.parentElement;
    const two = pane.parentElement;
    if (!two) return null;
    const paneRect = pane.getBoundingClientRect();
    let conversation = null;
    let bgLeft = null;
    let bgRight = null;
    for (const child of two.children) {
      if (child === pane) continue;
      const cs = getComputedStyle(child);
      const rect = child.getBoundingClientRect();
      if (cs.position === 'absolute' && child.children.length === 2) {
        const [a, b] = child.children;
        if (parseFloat(getComputedStyle(a).borderLeftWidth) > 0
            && parseFloat(getComputedStyle(b).borderLeftWidth) > 0) {
          bgLeft = a;
          bgRight = b;
          continue;
        }
      }
      if (!conversation && cs.position === 'relative'
          && rect.width > 200 && rect.left >= paneRect.right - 2) {
        conversation = child;
      }
    }
    if (!conversation) return null;
    return { pane, conversation, bgLeft, bgRight };
  }

  const handle = document.createElement('div');
  handle.id = 'chatdesk-divider';
  handle.title = 'Drag to resize chat list (double-click to reset)';
  Object.assign(handle.style, {
    position: 'fixed', top: '0', bottom: '0', width: '7px',
    marginLeft: '-3px', cursor: 'ew-resize', zIndex: '9999',
    background: 'transparent', touchAction: 'none', display: 'none',
  });
  let dragging = false;
  handle.addEventListener('mouseenter', () => { handle.style.background = 'rgba(139,92,246,.55)'; });
  handle.addEventListener('mouseleave', () => { if (!dragging) handle.style.background = 'transparent'; });
  document.body.appendChild(handle);

  let cols = null;
  function setBox(el, w) {
    el.style.setProperty('box-sizing', 'border-box', 'important');
    el.style.setProperty('flex', '0 0 ' + w + 'px', 'important');
    el.style.setProperty('width', w + 'px', 'important');
    el.style.setProperty('min-width', w + 'px', 'important');
    el.style.setProperty('max-width', w + 'px', 'important');
  }
  function apply() {
    cols = findColumns();
    if (!cols) { handle.style.display = 'none'; return; }
    const { pane, conversation, bgLeft, bgRight } = cols;
    if (width) {
      const w = Math.min(width, Math.round(window.innerWidth * 0.55));
      setBox(pane, w);
      pane.style.setProperty('overflow', 'hidden', 'important');
      conversation.style.setProperty('flex', '1 1 0%', 'important');
      conversation.style.setProperty('min-width', '0', 'important');
      // Background/border layer must track the pane, otherwise its
      // 30% column border stays as a stray line in the conversation.
      if (bgLeft) setBox(bgLeft, w);
      if (bgRight) {
        bgRight.style.setProperty('flex', '1 1 0%', 'important');
        bgRight.style.setProperty('min-width', '0', 'important');
      }
    }
    const paneRect = pane.getBoundingClientRect();
    const convRect = conversation.getBoundingClientRect();
    if (Math.abs(paneRect.right - convRect.left) > 12
        || paneRect.right < 200 || paneRect.right > window.innerWidth - 200) {
      handle.style.display = 'none';
      return;
    }
    handle.style.display = 'block';
    handle.style.left = paneRect.right + 'px';
  }

  handle.addEventListener('mousedown', (e) => {
    if (!cols) return;
    dragging = true;
    e.preventDefault();
    const left = cols.pane.getBoundingClientRect().left;
    const move = (ev) => {
      width = Math.max(MIN, Math.min(MAX, Math.round(ev.clientX - left)));
      apply();
    };
    const up = () => {
      dragging = false;
      handle.style.background = 'transparent';
      if (width) localStorage.setItem(KEY, String(width));
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      // Let WhatsApp's virtualized list relayout rows/badge/footer.
      window.dispatchEvent(new Event('resize'));
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  });
  handle.addEventListener('dblclick', () => {
    width = null;
    localStorage.removeItem(KEY);
    if (cols) {
      for (const el of [cols.pane, cols.conversation, cols.bgLeft, cols.bgRight]) {
        if (!el) continue;
        for (const prop of OUR_PROPS) el.style.removeProperty(prop);
      }
    }
    apply();
    window.dispatchEvent(new Event('resize'));
  });

  apply();
  setInterval(apply, 700);
  window.addEventListener('resize', apply);
  // One relayout nudge after cleanup so clipped rows/badge/footer
  // re-render at the real pane width.
  setTimeout(() => window.dispatchEvent(new Event('resize')), 400);
})();
`;

function setProgress(value, text) {
  if (loaderDone || !splash || splash.isDestroyed()) return;
  splash.webContents.send('loader-progress', { value, text });
}

function finishLoading() {
  if (loaderDone) return;
  loaderDone = true;
  if (splash && !splash.isDestroyed()) splash.close();
  splash = null;
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    focusWhatsApp();
  }
}

function createWindow() {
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
  splash.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    show: false,
    backgroundColor: '#0a0a0d',
    autoHideMenuBar: true,
    title: 'ChatDesk',
    icon: loadAppIcon(),
    webPreferences: {
      partition: 'persist:chatdesk',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  const wa = win.webContents;
  handleShortcuts(wa);
  win.on('focus', focusWhatsApp);
  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });

  const applyTheme = () => {
    try {
      const css = fs.readFileSync(path.join(__dirname, 'whatsapp-theme.css'), 'utf8');
      wa.insertCSS(css).catch(() => {});
    } catch { /* theme is cosmetic; never block WhatsApp */ }
  };
  const applyDivider = () => {
    wa.executeJavaScript(DIVIDER_SCRIPT).catch(() => {});
  };

  let poll = null;
  wa.on('did-start-loading', () => setProgress(24, 'Connecting…'));
  wa.on('dom-ready', () => {
    applyTheme();
    applyDivider();
    setProgress(58, 'Loading your chats…');
    const started = Date.now();
    if (poll) clearInterval(poll);
    poll = setInterval(async () => {
      try {
        const ready = await wa.executeJavaScript(
          '!!(document.querySelector(\'[aria-label="Chat list"]\')'
          + ' || document.querySelector(\'[data-testid="chat-list"]\')'
          + ' || document.querySelector(\'canvas[aria-label*="Scan"]\')'
          + ' || document.querySelector(\'[contenteditable="true"]\'))',
        );
        if (ready) {
          clearInterval(poll);
          applyDivider();
          finishLoading();
          return;
        }
      } catch { /* page not ready yet */ }
      if (Date.now() - started > 30000) {
        clearInterval(poll);
        finishLoading();
      }
    }, 500);
  });
  wa.on('did-navigate', () => { applyTheme(); applyDivider(); });
  wa.on('did-finish-load', () => { applyTheme(); applyDivider(); setProgress(82, 'Almost there…'); });
  wa.on('did-fail-load', (_e, errorCode) => {
    if (errorCode === -3) return;
    setProgress(24, 'Connection hiccup — retrying…');
    setTimeout(() => { if (!wa.isDestroyed()) wa.reload(); }, 2500);
  });
  wa.on('page-title-updated', (_e, title) => {
    const m = /\((\d+)\)/.exec(title || '');
    const count = m ? Number(m[1]) : 0;
    if (app.setBadgeCount) app.setBadgeCount(count);
    if (win) win.setTitle(count ? `(${count}) ChatDesk` : 'ChatDesk');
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
}


// App icon (v0.1.7): nativeImage.createFromPath() cannot reliably read
// inside app.asar, which left the tray icon empty/invisible. The icon
// is asarUnpack-ed (real file under resources/app.asar.unpacked) and
// also loaded via fs+buffer, which Electron's asar support handles.
function appIconPath() {
  const p = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  return p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}
function loadAppIcon(size) {
  let img = nativeImage.createEmpty();
  try { img = nativeImage.createFromBuffer(fs.readFileSync(appIconPath())); } catch {}
  if (img.isEmpty()) { try { img = nativeImage.createFromPath(appIconPath()); } catch {} }
  if (img.isEmpty()) console.error('[ChatDesk] app icon failed to load:', appIconPath());
  return size ? img.resize({ width: size, height: size }) : img;
}

function createTray() {
  const img = loadAppIcon(22);
  tray = new Tray(img);
  tray.setToolTip('ChatDesk');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open ChatDesk', click: showWindow },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { win.isVisible() ? win.hide() : showWindow(); });
}

app.whenReady().then(() => {
  const waSession = session.fromPartition('persist:chatdesk');
  waSession.setUserAgent(CHROME_UA);
  session.defaultSession.setUserAgent(CHROME_UA);
  const allowed = new Set([
    'clipboard-read', 'clipboard-sanitized-write', 'media',
    'notifications', 'fullscreen', 'pointerLock',
  ]);
  const isWhatsApp = (url) => {
    try { return new URL(url).hostname === 'web.whatsapp.com'; } catch { return false; }
  };
  waSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(allowed.has(permission) && isWhatsApp(contents.getURL()));
  });
  waSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => (
    allowed.has(permission) && isWhatsApp(requestingOrigin || (contents && contents.getURL()) || '')
  ));
  // Real Edit menu (hidden until Alt): its roles register the
  // Ctrl+C/V/X/A accelerators natively. Menu.setApplicationMenu(null)
  // in earlier versions left edit shortcuts to chance on Linux.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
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
        { role: 'reload' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
      ],
    },
  ]));
  createWindow();
  try { createTray(); } catch { /* tray is optional */ }
  app.on('activate', () => { if (win) win.show(); });
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in tray */ });
