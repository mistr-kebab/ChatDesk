const { app, BrowserWindow, shell, Menu, Tray, nativeImage, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');


// WhatsApp Web rejects Electron user agents ("works with Chrome 100+").
// Present as the Chrome version Electron ships with.
const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let win;
let tray;
let guest; // WhatsApp webview contents, for focus restore
let quitting = false;
// Set while we re-send a trusted Escape into WhatsApp, so the
// before-input-event handler lets that one through to the page.
let resendingEscape = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  // Keyboard focus must land in the WhatsApp guest, not the shell,
  // or typing goes nowhere after restoring from tray/minimize.
  if (guest && !guest.isDestroyed()) guest.focus();
}

app.on('second-instance', showWindow);

// WhatsApp Web natively closes the open chat on Escape, but only when
// focus is not trapped in the message box / search field. Intercept
// Escape in the guest, blur whatever is focused, then re-send a real
// (trusted) Escape so WhatsApp's own handler closes the chat, panel
// or search exactly like the desktop app.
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

function handleShortcuts(contents) {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = (input.key || '').toLowerCase();
    const isGuest = contents !== (win && win.webContents);
    if (key === 'escape' && !resendingEscape && isGuest) {
      event.preventDefault();
      closeChatWithEscape(contents);
      return;
    }
    // Edit shortcuts do not reach <webview> guests on their own
    // (no application menu = no accelerators), which broke typing
    // workflows like Ctrl+V image paste. Route them explicitly.
    if (!isGuest) return;
    const mod = input.control || input.meta;
    const edit = {
      c: () => contents.copy(),
      v: () => contents.paste(),
      x: () => contents.cut(),
      a: () => contents.selectAll(),
      z: () => (input.shift ? contents.redo() : contents.undo()),
      y: () => contents.redo(),
    };
    if (mod && edit[key]) {
      event.preventDefault();
      edit[key]();
    } else if (input.shift && key === 'insert') {
      event.preventDefault();
      contents.paste();
    } else if (input.control && key === 'insert') {
      event.preventDefault();
      contents.copy();
    }
  });
}

app.on('web-contents-created', (_event, contents) => {
  handleShortcuts(contents);
  if (contents.getType() === 'webview') {
    guest = contents;
    contents.on('dom-ready', () => { if (win && win.isFocused()) contents.focus(); });
    // Right-click edit menu (paste etc.) inside WhatsApp.
    contents.on('context-menu', (_e, params) => {
      const flags = params.editFlags || {};
      const items = [];
      if (params.misspelledWord) {
        for (const s of params.dictionarySuggestions || []) {
          items.push({ label: s, click: () => contents.replaceMisspelling(s) });
        }
        if (items.length) items.push({ type: 'separator' });
      }
      items.push(
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', enabled: !!flags.canCut, click: () => contents.cut() },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', enabled: !!flags.canCopy, click: () => contents.copy() },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', enabled: !!flags.canPaste, click: () => contents.paste() },
        { type: 'separator' },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', enabled: !!flags.canSelectAll, click: () => contents.selectAll() },
      );
      Menu.buildFromTemplate(items).popup({ window: win });
    });
    // ChatDesk palette over native WhatsApp Web (layout untouched).
    // insertCSS is per-document, so re-apply on every navigation.
    const applyTheme = () => {
      try {
        const css = fs.readFileSync(path.join(__dirname, 'whatsapp-theme.css'), 'utf8');
        contents.insertCSS(css).catch(() => {});
      } catch { /* theme is cosmetic; never block WhatsApp */ }
    };
    contents.on('dom-ready', applyTheme);
    contents.on('did-navigate', applyTheme);
    contents.on('did-finish-load', applyTheme);
    contents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url);
      return { action: 'deny' };
    });
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    // ChatDesk charcoal background, so there is no visible chrome
    // around the page while it loads.
    backgroundColor: '#0a0a0d',
    autoHideMenuBar: true,
    title: 'ChatDesk',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      spellcheck: true,
    },
  });

  win.webContents.on('will-attach-webview', (_e, _prefs, params) => { params.useragent = CHROME_UA; });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.on('focus', () => {
    if (guest && !guest.isDestroyed()) guest.focus();
  });

  win.on('close', (e) => {
    if (!quitting) { e.preventDefault(); win.hide(); }
  });

  // Links from the shell (not the WhatsApp webview) go to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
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

ipcMain.on('badge', (_e, count) => {
  if (app.setBadgeCount) app.setBadgeCount(Number(count) || 0);
  if (win) win.setTitle(count ? `(${count}) ChatDesk` : 'ChatDesk');
});

app.whenReady().then(() => {
  const waSession = session.fromPartition('persist:chatdesk');
  waSession.setUserAgent(CHROME_UA);
  session.defaultSession.setUserAgent(CHROME_UA);
  // WhatsApp needs clipboard/media/notification access (image paste,
  // voice notes, calls). Grant only to WhatsApp's own origin.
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
