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
// Theme accent presets, shared by the settings panel, titlebar and
// the custom loading screen. Persisted in accounts.json so the
// splash (separate session, no WhatsApp localStorage) can match.
const ACCENTS = {
  Purple: ['#8b5cf6', '#382a5e'],
  Green: ['#25d366', '#005c4b'],
  Blue: ['#3b82f6', '#1e3a5f'],
  Pink: ['#ec4899', '#5b2140'],
  Orange: ['#f97316', '#5c3317'],
  Red: ['#ef4444', '#5c1f1f'],
};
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
    position: 'fixed', top: '38px', bottom: '0', width: '7px',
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

// Injected settings gear (bottom of icon rail, above avatar)
// + panel: account switch/add/rename/remove, theme accent
// presets, chat-list width reset, reload/quit. Replaces the
// v0.1.9 account pill. Talks to main via console.log bridge
// (the WhatsApp window has no preload, on purpose).
const ACCOUNT_SCRIPT = `
(() => {
  if (window.__chatdeskSettingsV1) return;
  window.__chatdeskSettingsV1 = true;
  const old = document.getElementById('chatdesk-accounts');
  if (old) old.remove();

  // Theme accent presets (persisted). Applied over whatsapp-theme.css.
  const ACCENTS = {
    Purple: ['#8b5cf6', '#382a5e'],
    Green: ['#25d366', '#005c4b'],
    Blue: ['#3b82f6', '#1e3a5f'],
    Pink: ['#ec4899', '#5b2140'],
    Orange: ['#f97316', '#5c3317'],
    Red: ['#ef4444', '#5c1f1f'],
  };
  const themeStyle = document.createElement('style');
  document.head.appendChild(themeStyle);
  function applyAccent(name) {
    const pair = ACCENTS[name] || ACCENTS.Purple;
    const [accent, bubble] = pair;
    document.documentElement.style.setProperty('--chatdesk-accent', accent);
    document.documentElement.style.setProperty('--chatdesk-bubble', bubble);
    themeStyle.textContent = ':root,.dark,body{'
      + '--teal:' + accent + ' !important;'
      + '--WDS-accent:' + accent + ' !important;'
      + '--unread-marker-background:' + accent + ' !important;'
      + '--button-primary-background:' + accent + ' !important;'
      + '--icon-ack:' + accent + ' !important;'
      + '--link:' + accent + ' !important;'
      + '--outgoing-background:' + bubble + ' !important;'
      + '--WDS-systems-bubble-surface-outgoing:' + bubble + ' !important;'
      + '}';
    try { localStorage.setItem('chatdesk-accent', name); } catch {}
  }
  let accentName = 'Purple';
  try { accentName = localStorage.getItem('chatdesk-accent') || 'Purple'; } catch {}
  if (!ACCENTS[accentName]) accentName = 'Purple';
  applyAccent(accentName);
  let lastState = null;
  // Main owns the persisted accent (splash needs it too); it pushes
  // the saved choice into every account window on refresh.
  window.__chatdeskSetAccent = (name) => {
    if (!ACCENTS[name] || name === accentName) return;
    accentName = name;
    applyAccent(name);
    if (lastState) window.__chatdeskSetAccounts(lastState);
  };

  const send = (action, id) => {
    console.log('__chatdesk_account__:' + action + ':' + (id || ''));
  };

  // Own profile for the account switcher: phone number from
  // WhatsApp's last-wid storage, active pfp from the rail avatar
  // (bottom-left). Reported to main, which persists both per
  // account so inactive accounts still show theirs. Only https
  // avatar URLs are kept (blob: URLs die with this window).
  function scrapeProfile() {
    try {
      let phone = '';
      const values = [];
      for (const key of ['last-wid-md', 'last-wid']) {
        const v = localStorage.getItem(key);
        if (v) values.push(v);
      }
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i) || '';
        if (/wid/i.test(key) && key !== 'last-wid-md' && key !== 'last-wid') {
          const v = localStorage.getItem(key);
          if (v) values.push(v);
        }
      }
      for (const v of values) {
        const m = /(\\d{7,15})(?::\\d+)?@(?:c\\.us|s\\.whatsapp\\.net)/.exec(v);
        if (m) { phone = m[1]; break; }
      }
      let avatar = '';
      const candidates = [];
      document.querySelectorAll('img').forEach((img) => {
        const src = img.currentSrc || img.src || '';
        if (!/^https:\\/\\//.test(src)) return;
        const r = img.getBoundingClientRect();
        if (r.width < 20 || r.width > 56 || r.height < 20 || r.height > 56) return;
        if (r.left > 80 || r.bottom < window.innerHeight - 110) return;
        candidates.push({ src, bottom: r.bottom });
      });
      candidates.sort((a, b) => b.bottom - a.bottom);
      if (candidates.length) avatar = candidates[0].src;
      if (phone || avatar) {
        send('profile', encodeURIComponent(JSON.stringify({ phone, avatar })));
      }
    } catch { /* profile is cosmetic; never break WhatsApp */ }
  }
  window.__chatdeskScrapeProfile = scrapeProfile;
  setTimeout(scrapeProfile, 1500);
  setInterval(scrapeProfile, 20000);

  // Settings gear: bottom of the WhatsApp icon rail, above the
  // profile avatar, under the media icon.
  const gear = document.createElement('button');
  gear.id = 'chatdesk-settings-gear';
  gear.title = 'ChatDesk settings';
  gear.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" '
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" '
    + 'stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/>'
    + '<path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06'
    + 'a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09'
    + 'a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83'
    + 'l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09'
    + 'a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83'
    + 'l.06.06a1.7 1.7 0 0 0 1.87.34h.09a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09'
    + 'a1.7 1.7 0 0 0 1 1.55h.09a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83'
    + 'l-.06.06a1.7 1.7 0 0 0-.34 1.87v.09a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09'
    + 'a1.7 1.7 0 0 0-1.51 1z"/></svg>';
  Object.assign(gear.style, {
    position: 'fixed', left: '12px', bottom: '110px', zIndex: '9998',
    width: '40px', height: '40px', borderRadius: '10px', border: '0',
    background: 'transparent', color: '#a7a7b3', cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: '0', outline: 'none',
  });
  gear.addEventListener('mouseenter', () => {
    gear.style.background = 'rgba(255,255,255,.08)';
    gear.style.color = '#fff';
  });
  gear.addEventListener('mouseleave', () => {
    gear.style.background = 'transparent';
    gear.style.color = '#a7a7b3';
  });
  document.body.appendChild(gear);

  const panel = document.createElement('div');
  panel.id = 'chatdesk-settings';
  Object.assign(panel.style, {
    position: 'fixed', left: '72px', bottom: '14px', zIndex: '9999',
    width: '304px', maxHeight: '78vh', overflowY: 'auto',
    background: '#1d2027', border: '1px solid rgba(255,255,255,.08)',
    borderRadius: '8px', padding: '8px', display: 'none',
    boxShadow: '0 8px 32px rgba(0,0,0,.6)', color: '#e9edef',
    fontFamily: 'inherit', fontSize: '14px',
  });
  document.body.appendChild(panel);

  let open = false;
  function setOpen(v) {
    open = v;
    panel.style.display = open ? 'block' : 'none';
  }
  gear.addEventListener('click', (e) => { e.stopPropagation(); scrapeProfile(); setOpen(!open); });
  document.addEventListener('click', (e) => {
    if (open && !panel.contains(e.target) && e.target !== gear) setOpen(false);
  }, true);

  function heading(text) {
    const h = document.createElement('div');
    h.textContent = text;
    Object.assign(h.style, {
      fontSize: '13px', fontWeight: '600', color: 'var(--chatdesk-accent,#8b5cf6)',
      margin: '18px 12px 6px',
    });
    return h;
  }
  const ICON = (paths) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" '
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" '
    + 'stroke-linejoin="round">' + paths + '</svg>';
  function rowButton(label, onClick, danger, icon) {
    const b = document.createElement('button');
    b.innerHTML = (icon ? '<span style="display:flex;color:'
      + (danger ? '#f87171' : '#aebac1') + '">' + icon + '</span>' : '')
      + '<span></span>';
    b.lastChild.textContent = label;
    Object.assign(b.style, {
      display: 'flex', alignItems: 'center', gap: '16px', width: '100%',
      textAlign: 'left', border: '0', background: 'transparent',
      color: danger ? '#f87171' : '#e9edef',
      padding: '11px 12px', borderRadius: '6px', cursor: 'pointer',
      fontSize: '15px', fontFamily: 'inherit',
    });
    b.addEventListener('mouseenter', () => { b.style.background = 'rgba(255,255,255,.06)'; });
    b.addEventListener('mouseleave', () => { b.style.background = 'transparent'; });
    b.addEventListener('click', onClick);
    return b;
  }

  window.__chatdeskSetAccounts = (state) => {
    lastState = state;
    panel.innerHTML = '';
    const title = document.createElement('div');
    title.textContent = 'ChatDesk settings';
    Object.assign(title.style, {
      fontSize: '19px', fontWeight: '600', padding: '10px 12px 2px',
    });
    panel.appendChild(title);

    panel.appendChild(heading('Accounts'));
    for (const acct of state.accounts) {
      const row = document.createElement('div');
      Object.assign(row.style, {
        display: 'flex', alignItems: 'center', gap: '14px',
        padding: '9px 12px', borderRadius: '6px', cursor: 'pointer',
        background: 'transparent',
      });
      const avatar = document.createElement('span');
      Object.assign(avatar.style, {
        width: '40px', height: '40px', borderRadius: '50%', flex: '0 0 auto',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden',
        background: acct.id === state.activeId
          ? 'var(--chatdesk-bubble,#382a5e)' : '#1d2027',
        border: '2px solid ' + (acct.id === state.activeId
          ? 'var(--chatdesk-accent,#8b5cf6)' : 'transparent'),
        fontWeight: '600', fontSize: '14px',
      });
      const initial = (acct.name || '?').trim().charAt(0).toUpperCase() || '?';
      if (acct.avatar) {
        const img = document.createElement('img');
        img.src = acct.avatar;
        img.alt = '';
        Object.assign(img.style, {
          width: '100%', height: '100%', objectFit: 'cover', display: 'block',
        });
        img.onerror = () => { img.remove(); avatar.textContent = initial; };
        avatar.appendChild(img);
      } else {
        avatar.textContent = initial;
      }
      const name = document.createElement('span');
      const phoneLabel = acct.phone ? '+' + acct.phone : '';
      const isDefaultName = /^Account \\d+$/.test(acct.name || '');
      const primary = isDefaultName && phoneLabel ? phoneLabel : acct.name;
      const status = acct.id === state.activeId ? 'Active account'
        : acct.unread > 0 ? acct.unread + ' unread' : 'Tap to switch';
      const sub = phoneLabel && primary !== phoneLabel
        ? phoneLabel + ' \u00b7 ' + status : status;
      name.innerHTML = '<span></span><span style="display:block;font-size:13px;'
        + 'color:#8696a0;margin-top:1px"></span>';
      name.firstChild.textContent = primary;
      name.lastChild.textContent = sub;
      Object.assign(name.style, { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
      const dots = document.createElement('button');
      dots.textContent = '···';
      dots.title = 'Rename / remove';
      Object.assign(dots.style, {
        border: '0', background: 'transparent', color: '#a7a7b3',
        cursor: 'pointer', fontSize: '16px', padding: '2px 6px',
        borderRadius: '6px',
      });
      dots.addEventListener('click', (e) => { e.stopPropagation(); send('menu', acct.id); });
      row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.06)'; });
      row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
      row.append(avatar, name, dots);
      row.addEventListener('click', () => { setOpen(false); send('switch', acct.id); });
      panel.appendChild(row);
    }
    panel.appendChild(rowButton('Add account', () => { setOpen(false); send('add', ''); }, false, ICON('<path d="M12 5v14M5 12h14"/>')));

    panel.appendChild(heading('Theme'));
    const swatches = document.createElement('div');
    Object.assign(swatches.style, { display: 'flex', gap: '10px', padding: '6px 12px 4px' });
    for (const [name, pair] of Object.entries(ACCENTS)) {
      const sw = document.createElement('button');
      sw.title = name;
      Object.assign(sw.style, {
        width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer',
        background: pair[0], padding: '0',
        border: '2px solid ' + (name === accentName ? '#fff' : 'transparent'),
      });
      sw.addEventListener('click', () => {
        accentName = name;
        applyAccent(name);
        send('accent', name);
        window.__chatdeskSetAccounts(state);
      });
      swatches.appendChild(sw);
    }
    panel.appendChild(swatches);

    panel.appendChild(heading('Chat list'));
    panel.appendChild(rowButton('Reset chat-list width', () => {
      try { localStorage.removeItem('chatdesk-pane-width-v2'); } catch {}
      setOpen(false);
      send('reload', '');
    }, false, ICON('<path d="M4 6h16M4 12h10M4 18h16"/>')));

    panel.appendChild(heading('App'));
    panel.appendChild(rowButton('Reload ChatDesk', () => { setOpen(false); send('reload', ''); }, false, ICON('<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>')));
    panel.appendChild(rowButton('Quit ChatDesk', () => send('quit', ''), true, ICON('<path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9"/>')));
  };
})();
`;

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
  for (const [wid, w] of windows) {
    if (wid !== id && !w.isDestroyed() && w.isVisible()) w.hide();
  }
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  target.webContents.focus();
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


// Custom titlebar (unreleased): frameless window, injected 38px
// charcoal bar replacing the OS minimize/maximize/close buttons.
// Drag via -webkit-app-region, buttons talk to main over the same
// console.log bridge as the account pill (no preload on purpose).
// WhatsApp content shifts down: #app gets margin-top + reduced
// height. Close still hides to tray (existing close handler).
function titlebarScript(account) {
  const nameJson = JSON.stringify(account.name)
    .replace(/`/g, '\\u0060').replace(/\$/g, '\\u0024');
  return `
(() => {
  if (window.__chatdeskTitlebarV1) {
    if (window.__chatdeskSetTitle) {
      window.__chatdeskSetTitle(${nameJson});
    }
    return;
  }
  window.__chatdeskTitlebarV1 = true;
  const style = document.createElement('style');
  style.textContent = '#app{height:calc(100% - 38px) !important;margin-top:38px !important;}'
    + '#chatdesk-titlebar button{-webkit-app-region:no-drag;}'
    + '#chatdesk-titlebar button:hover{background:rgba(255,255,255,.1) !important;color:#fff !important;}'
    + '#chatdesk-titlebar button.cd-close:hover{background:#e81123 !important;color:#fff !important;}'
    + '#chatdesk-titlebar button:active{background:rgba(255,255,255,.18) !important;}'
    + '#chatdesk-titlebar button.cd-close:active{background:#c50f1f !important;}';
  document.head.appendChild(style);
  const bar = document.createElement('div');
  bar.id = 'chatdesk-titlebar';
  Object.assign(bar.style, {
    position: 'fixed', top: '0', left: '0', right: '0', height: '38px',
    zIndex: '10000', display: 'flex', alignItems: 'stretch',
    background: '#101014', color: '#a7a7b3',
    borderBottom: '1px solid rgba(255,255,255,.06)',
    fontFamily: 'inherit', userSelect: 'none',
    WebkitAppRegion: 'drag',
  });
  const send = (action) => console.log('__chatdesk_window__:' + action);
  const label = document.createElement('div');
  Object.assign(label.style, {
    display: 'flex', alignItems: 'center', gap: '8px',
    padding: '0 12px', fontSize: '13px', fontWeight: '600',
    color: '#ececf1', whiteSpace: 'nowrap', overflow: 'hidden',
  });
  const dot = document.createElement('span');
  Object.assign(dot.style, {
    width: '18px', height: '18px', borderRadius: '6px 6px 6px 2px',
    background: 'var(--chatdesk-bubble,#382a5e)',
    border: '1px solid var(--chatdesk-accent,#8b5cf6)',
    display: 'inline-block', flex: '0 0 auto',
  });
  const text = document.createElement('span');
  window.__chatdeskSetTitle = (name) => {
    text.textContent = name && name !== 'Account 1'
      ? 'ChatDesk — ' + name : 'ChatDesk';
  };
  window.__chatdeskSetTitle(${nameJson});
  label.append(dot, text);
  const spacer = document.createElement('div');
  spacer.style.flex = '1';
  bar.append(label, spacer);

  const svg = (paths) => '<svg width="15" height="15" viewBox="0 0 24 24" '
    + 'fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" stroke-linejoin="round">' + paths + '</svg>';
  const ICONS = {
    minimize: svg('<path d="M5 12h14"/>'),
    maximize: svg('<rect x="5" y="5" width="14" height="14" rx="2"/>'),
    restore: svg('<rect x="4" y="8" width="12" height="12" rx="2"/>'
      + '<path d="M8 8V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  };
  const buttons = {};
  for (const [action, title] of [['minimize', 'Minimize'],
      ['maximize', 'Maximize'], ['close', 'Close']]) {
    const b = document.createElement('button');
    b.innerHTML = ICONS[action];
    b.title = title;
    if (action === 'close') b.className = 'cd-close';
    Object.assign(b.style, {
      width: '38px', height: '30px', border: '0', padding: '0',
      margin: '4px 2px', borderRadius: '7px',
      background: 'transparent', color: '#c9ccd4', cursor: 'pointer',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      outline: 'none', transition: 'background .12s, color .12s',
    });
    b.addEventListener('click', () => send(action));
    if (action === 'close') b.style.marginRight = '6px';
    buttons[action] = b;
    bar.appendChild(b);
  }
  window.__chatdeskSetMaximized = (max) => {
    buttons.maximize.innerHTML = max ? ICONS.restore : ICONS.maximize;
    buttons.maximize.title = max ? 'Restore' : 'Maximize';
  };
  bar.addEventListener('dblclick', (e) => {
    if (e.target === bar || e.target === spacer || label.contains(e.target)) {
      send('maximize');
    }
  });
  document.body.appendChild(bar);
})();
`;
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

  let poll = null;
  wa.on('did-start-loading', () => { if (win.__chatdeskSplash) setProgress(24, 'Connecting…'); });
  wa.on('dom-ready', () => {
    applyTheme();
    applyDivider();
    applyAccounts();
    applyTitlebar();
    if (!win.__chatdeskSplash) return;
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
          applyAccounts();
          win.__chatdeskSplash = false;
          finishLoading();
          return;
        }
      } catch { /* page not ready yet */ }
      if (Date.now() - started > 30000) {
        clearInterval(poll);
        win.__chatdeskSplash = false;
        finishLoading();
      }
    }, 500);
  });
  wa.on('did-navigate', () => { applyTheme(); applyDivider(); applyAccounts(); applyTitlebar(); });
  wa.on('did-finish-load', () => {
    applyTheme(); applyDivider(); applyAccounts(); applyTitlebar();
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
