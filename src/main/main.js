const { app, BrowserWindow, shell, Menu, Tray, nativeImage, ipcMain } = require('electron');
const path = require('path');

let win;
let tray;
let quitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#000000',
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
  Menu.setApplicationMenu(null);
  createWindow();
  try { createTray(); } catch { /* tray is optional */ }
  app.on('activate', () => { if (win) win.show(); });
});

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in tray */ });
