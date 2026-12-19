const { nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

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

// Real app icon for the titlebar, embedded as a data URI (the page
// is web.whatsapp.com, so a local file path would not load there).
// Rendered at 18px; 36px source keeps it crisp on HiDPI.
let titlebarIconUri = null;
function getTitlebarIconUri() {
  if (titlebarIconUri === null) {
    try {
      const img = loadAppIcon(36);
      titlebarIconUri = img.isEmpty() ? '' : img.toDataURL();
    } catch { titlebarIconUri = ''; }
  }
  return titlebarIconUri;
}

module.exports = { appIconPath, loadAppIcon, getTitlebarIconUri };
