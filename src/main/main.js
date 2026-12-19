const { app, BrowserWindow, shell, Menu, Tray, nativeImage, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');


// WhatsApp Web rejects Electron user agents ("works with Chrome 100+").
// Present as the Chrome version Electron ships with.
const CHROME_UA = `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
app.userAgentFallback = CHROME_UA;

let win;
let tray;
let quitting = false;
// Set while we re-send a trusted Escape into WhatsApp, so the
// before-input-event handler lets that one through to the page.
let resendingEscape = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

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
    if (key === 'escape' && !resendingEscape && contents !== (win && win.webContents)) {
      event.preventDefault();
      closeChatWithEscape(contents);
    }
  });
}

app.on('web-contents-created', (_event, contents) => {
  handleShortcuts(contents);
  if (contents.getType() === 'webview') {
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
    { label: 'Open ChatDesk', click: () => { win.show(); win.focus(); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { win.isVisible() ? win.hide() : (win.show(), win.focus()); });
}

ipcMain.on('badge', (_e, count) => {
  if (app.setBadgeCount) app.setBadgeCount(Number(count) || 0);
  if (win) win.setTitle(count ? `(${count}) ChatDesk` : 'ChatDesk');
});

app.whenReady().then(() => {
  session.fromPartition('persist:chatdesk').setUserAgent(CHROME_UA);
  session.defaultSession.setUserAgent(CHROME_UA);
  Menu.setApplicationMenu(null);
  createWindow();
  try { createTray(); } catch { /* tray is optional */ }
  app.on('activate', () => { if (win) win.show(); });
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in tray */ });
