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
function healSessionEnv() {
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
}

module.exports = { healSessionEnv };
