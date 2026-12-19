const { app, BrowserWindow, WebContentsView, shell, Menu, Tray, nativeImage, session } = require('electron');
const path = require('path');
const fs = require('fs');

// WhatsApp Web rejects Electron user agents ("works with Chrome 100+").
// Present as the Chrome version Electron ships with.
const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let win;
let tray;
let waView; // WhatsApp WebContentsView (native view, NOT a <webview>)
let loaderView;
let quitting = false;
let loaderDone = false;
// Set while we re-send a trusted Escape into WhatsApp, so the
// before-input-event handler lets that one through to the page.
let resendingEscape = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function focusWhatsApp() {
  if (waView && !waView.webContents.isDestroyed()) waView.webContents.focus();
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

// NOTE v0.1.2: the old <webview> shell swallowed real keyboard input
// (caret showed in the message box, physical keys / Ctrl+V image
// paste did nothing; only CDP synthetic input worked). WhatsApp now
// lives in a native WebContentsView with no shell renderer competing
// for focus, and edit shortcuts are NOT intercepted anymore —
// Chromium handles Ctrl+C/V/X/A natively in the page, including
// image paste with full clipboardData for WhatsApp's paste handler.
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
// (right). Injected into WhatsApp Web: finds the chat-list pane,
// pins its width, adds a drag handle on its right edge and persists
// the width in localStorage (persist:chatdesk partition, so it
// survives restarts). Double-click the handle to reset.
const DIVIDER_SCRIPT = `
(() => {
  if (window.__chatdeskDivider) return;
  window.__chatdeskDivider = true;
  const KEY = 'chatdesk-pane-width';
  const MIN = 260, MAX = 760;
  let width = parseInt(localStorage.getItem(KEY) || '', 10);
  if (!width || width < MIN || width > MAX) width = null;

  function findPane() {
    const list = document.querySelector('[aria-label="Chat list"]')
      || document.querySelector('[data-testid="chat-list"]');
    if (!list) return null;
    let el = list;
    while (el && el.parentElement) {
      const parent = el.parentElement;
      const style = getComputedStyle(parent);
      const rect = el.getBoundingClientRect();
      if ((style.display === 'flex' || style.display === 'grid')
          && parent.children.length >= 2
          && rect.width >= 200 && rect.width <= 900
          && rect.left < 120) return el;
      el = parent;
    }
    return null;
  }

  const handle = document.createElement('div');
  handle.id = 'chatdesk-divider';
  handle.title = 'Drag to resize chat list (double-click to reset)';
  Object.assign(handle.style, {
    position: 'fixed', top: '0', bottom: '0', width: '7px',
    marginLeft: '-3px', cursor: 'ew-resize', zIndex: '9999',
    background: 'transparent', touchAction: 'none',
  });
  let dragging = false;
  handle.addEventListener('mouseenter', () => { handle.style.background = 'rgba(139,92,246,.55)'; });
  handle.addEventListener('mouseleave', () => { if (!dragging) handle.style.background = 'transparent'; });
  document.body.appendChild(handle);

  let pane = null;
  function apply() {
    pane = findPane();
    if (!pane) { handle.style.display = 'none'; return; }
    if (width) {
      pane.style.setProperty('flex', '0 0 ' + width + 'px', 'important');
      pane.style.setProperty('width', width + 'px', 'important');
      pane.style.setProperty('min-width', width + 'px', 'important');
      pane.style.setProperty('max-width', width + 'px', 'important');
    }
    const rect = pane.getBoundingClientRect();
    handle.style.display = 'block';
    handle.style.left = rect.right + 'px';
  }

  handle.addEventListener('mousedown', (e) => {
    dragging = true;
    e.preventDefault();
    const move = (ev) => {
      width = Math.max(MIN, Math.min(MAX, Math.round(ev.clientX)));
      apply();
    };
    const up = () => {
      dragging = false;
      handle.style.background = 'transparent';
      if (width) localStorage.setItem(KEY, String(width));
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  });
  handle.addEventListener('dblclick', () => {
    width = null;
    localStorage.removeItem(KEY);
    if (pane) {
      pane.style.removeProperty('flex');
      pane.style.removeProperty('width');
      pane.style.removeProperty('min-width');
      pane.style.removeProperty('max-width');
    }
    apply();
  });

  apply();
  setInterval(apply, 700);
  window.addEventListener('resize', apply);
})();
`;

function setProgress(value, text) {
  if (loaderDone || !loaderView || loaderView.webContents.isDestroyed()) return;
  loaderView.webContents.send('loader-progress', { value, text });
}

function finishLoading() {
  if (loaderDone) return;
  loaderDone = true;
  if (loaderView && !loaderView.webContents.isDestroyed()) {
    loaderView.webContents.send('loader-progress', { value: 100, text: 'Ready' });
  }
  setTimeout(() => {
    if (win && loaderView) {
      try { win.contentView.removeChildView(loaderView); } catch { /* already gone */ }
      if (!loaderView.webContents.isDestroyed()) loaderView.webContents.close();
      loaderView = null;
    }
    focusWhatsApp();
  }, 250);
}

function layoutViews() {
  if (!win) return;
  const { width, height } = win.getContentBounds();
  const bounds = { x: 0, y: 0, width, height };
  if (waView) waView.setBounds(bounds);
  if (loaderView) loaderView.setBounds(bounds);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#0a0a0d',
    autoHideMenuBar: true,
    title: 'ChatDesk',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadURL('about:blank');

  waView = new WebContentsView({
    webPreferences: {
      partition: 'persist:chatdesk',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  const wa = waView.webContents;
  handleShortcuts(wa);

  loaderView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  loaderView.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.contentView.addChildView(waView);
  win.contentView.addChildView(loaderView);
  layoutViews();
  win.on('resize', layoutViews);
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

function createTray() {
  const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  const img = nativeImage.createFromPath(iconPath).resize({ width: 22, height: 22 });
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
  Menu.setApplicationMenu(null);
  createWindow();
  try { createTray(); } catch { /* tray is optional */ }
  app.on('activate', () => { if (win) win.show(); });
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in tray */ });
