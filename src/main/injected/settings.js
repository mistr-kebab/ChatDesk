// Injected settings gear + panel: accounts, theme accent/mode,
// behaviour toggles, privacy/hide options, downloads, updates,
// diagnostics. Talks to main via console.log bridge (the WhatsApp
// window has no preload, on purpose). Also: privacy blur overlay,
// hide Meta AI/Status/Channels, notification-click focus.
const ACCOUNT_SCRIPT = `
(() => {
  if (window.__chatdeskSettingsV2) return;
  window.__chatdeskSettingsV2 = true;
  const old = document.getElementById('chatdesk-accounts');
  if (old) old.remove();

  const I18N = {
    en: {
      settings: 'ChatDesk settings', accounts: 'Accounts', theme: 'Theme',
      active: 'Active account', unread: (n) => n + ' unread', tap: 'Tap to switch',
      hibernated: 'Hibernated — tap to wake', add: 'Add account',
      renameRemove: 'Rename / remove', chatList: 'Chat list',
      resetWidth: 'Reset chat-list width', app: 'App', reload: 'Reload ChatDesk',
      quit: 'Quit ChatDesk', behaviour: 'Behaviour', privacy: 'Privacy & view',
      startMinimized: 'Start minimized', autostart: 'Start on login',
      closeToTray: 'Close to tray', notifications: 'Notifications',
      globalShortcut: 'Global shortcut (Ctrl+Alt+C)',
      privacyBlur: 'Blur chats when unfocused',
      hideMetaAI: 'Hide Meta AI', hideStatus: 'Hide Status',
      hideChannels: 'Hide Channels',
      themeDark: 'Dark', themeLight: 'Light', themeSystem: 'System',
      language: 'Language', langAuto: 'Auto',
      hibernate: 'Hibernate inactive accounts',
      never: 'Never', minutes: (n) => n + ' min',
      downloads: 'Downloads', downloadDir: 'Download folder…',
      downloadDefault: 'System Downloads folder',
      updates: 'Updates', checkUpdates: 'Check for updates',
      updateAvailable: (v) => 'Update available: ' + v,
      diagnostics: 'Copy version info', copied: 'Copied!',
      version: (v) => 'ChatDesk ' + v,
      blurred: 'ChatDesk is blurred — click to show',
    },
    de: {
      settings: 'ChatDesk-Einstellungen', accounts: 'Konten', theme: 'Design',
      active: 'Aktives Konto', unread: (n) => n + ' ungelesen', tap: 'Tippen zum Wechseln',
      hibernated: 'Im Ruhezustand — tippen zum Aufwecken', add: 'Konto hinzufügen',
      renameRemove: 'Umbenennen / entfernen', chatList: 'Chatliste',
      resetWidth: 'Breite der Chatliste zurücksetzen', app: 'App',
      reload: 'ChatDesk neu laden', quit: 'ChatDesk beenden',
      behaviour: 'Verhalten', privacy: 'Privatsphäre & Ansicht',
      startMinimized: 'Minimiert starten', autostart: 'Beim Anmelden starten',
      closeToTray: 'In die Taskleiste schließen', notifications: 'Benachrichtigungen',
      globalShortcut: 'Globale Tastenkombi (Strg+Alt+C)',
      privacyBlur: 'Chats bei Fokusverlust verwischen',
      hideMetaAI: 'Meta AI ausblenden', hideStatus: 'Status ausblenden',
      hideChannels: 'Kanäle ausblenden',
      themeDark: 'Dunkel', themeLight: 'Hell', themeSystem: 'System',
      language: 'Sprache', langAuto: 'Auto',
      hibernate: 'Inaktive Konten in Ruhezustand',
      never: 'Nie', minutes: (n) => n + ' Min.',
      downloads: 'Downloads', downloadDir: 'Download-Ordner…',
      downloadDefault: 'System-Downloads-Ordner',
      updates: 'Updates', checkUpdates: 'Nach Updates suchen',
      updateAvailable: (v) => 'Update verfügbar: ' + v,
      diagnostics: 'Versionsinfo kopieren', copied: 'Kopiert!',
      version: (v) => 'ChatDesk ' + v,
      blurred: 'ChatDesk ist verwischt — klicken zum Anzeigen',
    },
  };
  let lang = /^de/i.test(navigator.language || '') ? 'de' : 'en';
  const L = () => I18N[lang] || I18N.en;

  const ACCENTS = {
    Purple: ['#8b5cf6', '#382a5e'],
    Green: ['#25d366', '#005c4b'],
    Blue: ['#3b82f6', '#1e3a5f'],
    Pink: ['#ec4899', '#5b2140'],
    Orange: ['#f97316', '#5c3317'],
    Red: ['#ef4444', '#5c1f1f'],
  };
  const LIGHT_BUBBLES = {
    Purple: '#d9d2f7', Green: '#d9fdd3', Blue: '#d3e5fd',
    Pink: '#fbd3e6', Orange: '#fde3c8', Red: '#fbd3d3',
  };
  let themeMode = 'dark';
  const themeStyle = document.createElement('style');
  document.head.appendChild(themeStyle);
  function applyAccent(name) {
    const [accent, darkBubble] = ACCENTS[name] || ACCENTS.Purple;
    const bubble = themeMode === 'light' ? (LIGHT_BUBBLES[name] || darkBubble) : darkBubble;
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
  window.__chatdeskSetAccent = (name) => {
    if (!ACCENTS[name] || name === accentName) return;
    accentName = name;
    applyAccent(name);
    if (lastState) window.__chatdeskSetAccounts(lastState);
  };

  const send = (action, id) => {
    console.log('__chatdesk_account__:' + action + ':' + (id || ''));
  };
  const sendSetting = (key, value) => {
    send('setting', encodeURIComponent(JSON.stringify({ key, value })));
  };

  // Notification click -> focus this account (main switches/shows).
  try {
    const NativeNotification = window.Notification;
    if (NativeNotification && !NativeNotification.__chatdeskWrapped) {
      const Wrapped = function (title, options) {
        const n = new NativeNotification(title, options);
        n.addEventListener('click', () => send('notification-click', ''));
        return n;
      };
      Object.defineProperty(Wrapped, 'permission', {
        get: () => NativeNotification.permission,
      });
      Wrapped.requestPermission = NativeNotification.requestPermission
        .bind(NativeNotification);
      Wrapped.__chatdeskWrapped = true;
      window.Notification = Wrapped;
    }
  } catch { /* notifications still work natively */ }

  function scrapeProfile() {
    if (document.hidden) return;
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
    } catch { /* cosmetic */ }
  }
  window.__chatdeskScrapeProfile = scrapeProfile;
  setTimeout(scrapeProfile, 1500);
  setInterval(scrapeProfile, 60000);

  // --- Privacy blur ---
  const blurOverlay = document.createElement('div');
  blurOverlay.id = 'chatdesk-privacy-blur';
  // Above gear (9998), panel/divider (9999) and titlebar (10000), and
  // covering the titlebar too, so nothing ChatDesk-drawn (gear, settings,
  // account name in the titlebar) stays readable while blurred. First
  // click focuses the window and hides the overlay, then controls work.
  Object.assign(blurOverlay.style, {
    position: 'fixed', inset: '0', zIndex: '10001',
    display: 'none', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(10,10,13,.55)', backdropFilter: 'blur(18px)',
    color: '#ececf1', fontSize: '15px', fontWeight: '600', cursor: 'pointer',
  });
  document.body.appendChild(blurOverlay);
  let blurEnabled = false;
  function updateBlur() {
    const show = blurEnabled && (!document.hasFocus() || document.hidden);
    blurOverlay.textContent = L().blurred;
    blurOverlay.style.display = show ? 'flex' : 'none';
  }
  window.addEventListener('blur', updateBlur);
  window.addEventListener('focus', updateBlur);
  document.addEventListener('visibilitychange', updateBlur);
  blurOverlay.addEventListener('click', () => { blurOverlay.style.display = 'none'; });

  // --- Hide Meta AI / Status / Channels (rail buttons by label) ---
  const HIDE_PATTERNS = {
    hideMetaAI: /meta ai/i,
    hideStatus: /^(status|updates)$/i,
    hideChannels: /channels|kanäle/i,
  };
  // The rail button sits inside wrapper divs that keep their height/margin
  // when only the button is display:none, leaving an empty gap. Climb to
  // the highest ancestor that wraps only this one rail item (no other
  // interactive descendants, still rail-sized) and hide that instead.
  function railWrapper(el) {
    let node = el;
    for (let i = 0; i < 5; i++) {
      const parent = node.parentElement;
      if (!parent || parent === document.body || parent.id === 'app') break;
      if (parent.closest('[id^="chatdesk-"]')) break;
      const interactive = parent.querySelectorAll('button,[role="button"],a');
      if (interactive.length !== 1 || interactive[0] !== el) break;
      const r = parent.getBoundingClientRect();
      if (r.width > 90 || r.height > 140) break;
      node = parent;
    }
    return node;
  }
  function applyHide() {
    const s = (lastState && lastState.settings) || {};
    document.querySelectorAll('button,[role="button"],a').forEach((el) => {
      if (el.closest('[id^="chatdesk-"]')) return;
      const label = (el.getAttribute('aria-label') || el.title || '').trim();
      if (!label) return;
      for (const [key, re] of Object.entries(HIDE_PATTERNS)) {
        if (!re.test(label)) continue;
        const r = el.getBoundingClientRect();
        // Icon rail only; already-hidden items have a zero rect, so let
        // those through too or they could never be unhidden again.
        if (r.width > 0 && r.left > 90) return;
        if (r.width === 0 && el.dataset.chatdeskHidden !== key) return;
        const wrapper = railWrapper(el);
        wrapper.style.display = s[key] ? 'none' : '';
        el.style.display = s[key] ? 'none' : '';
        // No leftover hitbox in the collapsed slot either.
        wrapper.style.pointerEvents = s[key] ? 'none' : '';
        el.style.pointerEvents = s[key] ? 'none' : '';
        if (s[key]) el.dataset.chatdeskHidden = key;
        else delete el.dataset.chatdeskHidden;
      }
    });
  }
  setInterval(() => { if (!document.hidden) applyHide(); }, 3000);

  // --- Gear + panel ---
  const gear = document.createElement('button');
  gear.id = 'chatdesk-settings-gear';
  gear.type = 'button';
  gear.title = 'ChatDesk settings';
  gear.setAttribute('aria-label', 'ChatDesk settings');
  gear.setAttribute('aria-haspopup', 'true');
  gear.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" '
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" '
    + 'stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/>'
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
    padding: '0', outline: 'none', visibility: 'hidden', pointerEvents: 'none',
    transition: 'bottom .25s ease, background .12s, color .12s',
  });
  gear.addEventListener('mouseenter', () => {
    gear.style.background = 'rgba(255,255,255,.08)';
    gear.style.color = '#fff';
  });
  gear.addEventListener('mouseleave', () => {
    gear.style.background = 'transparent';
    gear.style.color = '#a7a7b3';
  });
  gear.addEventListener('focus', () => { gear.style.boxShadow = '0 0 0 2px var(--chatdesk-accent,#8b5cf6)'; });
  gear.addEventListener('blur', () => { gear.style.boxShadow = 'none'; });
  document.body.appendChild(gear);

  const panel = document.createElement('div');
  panel.id = 'chatdesk-settings';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'ChatDesk settings');
  Object.assign(panel.style, {
    position: 'fixed', left: '72px', bottom: '14px', zIndex: '9999',
    width: '320px', maxHeight: '84vh', overflowY: 'auto',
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
    gear.setAttribute('aria-expanded', String(open));
  }
  gear.addEventListener('click', (e) => { e.stopPropagation(); scrapeProfile(); setOpen(!open); });
  document.addEventListener('click', (e) => {
    if (open && !panel.contains(e.target) && !gear.contains(e.target)) setOpen(false);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') { setOpen(false); gear.focus(); }
  }, true);

  // Gear only once WhatsApp is actually usable: visible chat list
  // or our connect screen. During WhatsApp's native startup screen
  // (logo + progress) it stays hidden and unclickable.
  function gearReady() {
    const visible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.display !== 'none'
        && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
    };
    const startup = document.querySelector(
      '#wa_web_initial_startup,#initial_startup,#startup');
    if (visible(startup)) return false;
    return visible(document.querySelector(
      '[aria-label="Chat list"],[data-testid="chat-list"]'))
      || !!document.querySelector('#chatdesk-connect.cd-open');
  }
  function updateGearVisibility() {
    const ready = gearReady();
    gear.style.visibility = ready ? 'visible' : 'hidden';
    gear.style.pointerEvents = ready ? 'auto' : 'none';
    if (!ready && open) setOpen(false);
  }
  updateGearVisibility();
  setInterval(updateGearVisibility, 500);

  function heading(text) {
    const h = document.createElement('div');
    h.textContent = text;
    Object.assign(h.style, {
      fontSize: '13px', fontWeight: '600',
      color: 'var(--chatdesk-accent,#8b5cf6)', margin: '18px 12px 6px',
    });
    return h;
  }
  const ICON = (paths) => '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" '
    + 'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" '
    + 'stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  function rowButton(label, onClick, danger, icon, sub) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.innerHTML = (icon ? '<span style="display:flex;color:'
      + (danger ? '#f87171' : '#aebac1') + '">' + icon + '</span>' : '')
      + '<span style="flex:1"><span></span>'
      + (sub ? '<span style="display:block;font-size:12px;color:#8696a0"></span>' : '')
      + '</span>';
    b.children[b.children.length - 1].firstChild.textContent = label;
    if (sub) b.children[b.children.length - 1].lastChild.textContent = sub;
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
  function toggleRow(label, key, value) {
    const row = document.createElement('button');
    row.type = 'button';
    row.setAttribute('role', 'switch');
    row.setAttribute('aria-checked', String(!!value));
    row.setAttribute('aria-label', label);
    const text = document.createElement('span');
    text.textContent = label;
    text.style.flex = '1';
    const track = document.createElement('span');
    Object.assign(track.style, {
      width: '38px', height: '22px', borderRadius: '11px', flex: '0 0 auto',
      background: value ? 'var(--chatdesk-accent,#8b5cf6)' : '#3a3f47',
      position: 'relative', transition: 'background .15s',
    });
    const knob = document.createElement('span');
    Object.assign(knob.style, {
      position: 'absolute', top: '3px', left: value ? '19px' : '3px',
      width: '16px', height: '16px', borderRadius: '50%', background: '#fff',
      transition: 'left .15s',
    });
    track.appendChild(knob);
    row.append(text, track);
    Object.assign(row.style, {
      display: 'flex', alignItems: 'center', gap: '16px', width: '100%',
      textAlign: 'left', border: '0', background: 'transparent', color: '#e9edef',
      padding: '10px 12px', borderRadius: '6px', cursor: 'pointer',
      fontSize: '15px', fontFamily: 'inherit',
    });
    row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.06)'; });
    row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
    row.addEventListener('click', () => sendSetting(key, !value));
    return row;
  }
  function segmented(label, key, value, options) {
    const wrap = document.createElement('div');
    wrap.style.padding = '4px 12px 8px';
    const lab = document.createElement('div');
    lab.textContent = label;
    Object.assign(lab.style, { fontSize: '15px', marginBottom: '8px' });
    const group = document.createElement('div');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', label);
    Object.assign(group.style, {
      display: 'flex', background: '#14161c', borderRadius: '8px', padding: '3px', gap: '3px',
    });
    for (const [val, text] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(value === val));
      Object.assign(b.style, {
        flex: '1', border: '0', borderRadius: '6px', padding: '7px 4px',
        cursor: 'pointer', fontSize: '13px', fontFamily: 'inherit',
        background: value === val ? 'var(--chatdesk-accent,#8b5cf6)' : 'transparent',
        color: value === val ? '#fff' : '#aebac1',
      });
      b.addEventListener('click', () => { if (value !== val) sendSetting(key, val); });
      group.appendChild(b);
    }
    wrap.append(lab, group);
    return wrap;
  }

  window.__chatdeskSetAccounts = (state) => {
    lastState = state;
    if (state.locale) lang = state.locale;
    const s = state.settings || {};
    const nextMode = s.themeMode === 'light' ? 'light'
      : s.themeMode === 'system'
        && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    if (nextMode !== themeMode) { themeMode = nextMode; applyAccent(accentName); }
    blurEnabled = !!s.privacyBlur;
    updateBlur();
    applyHide();
    const l = L();
    gear.title = l.settings;
    gear.setAttribute('aria-label', l.settings);
    panel.setAttribute('aria-label', l.settings);
    panel.innerHTML = '';
    const title = document.createElement('div');
    title.textContent = l.settings;
    Object.assign(title.style, { fontSize: '19px', fontWeight: '600', padding: '10px 12px 2px' });
    panel.appendChild(title);
    if (state.version) {
      const v = document.createElement('div');
      v.textContent = l.version(state.version);
      Object.assign(v.style, { fontSize: '12px', color: '#8696a0', padding: '0 12px' });
      panel.appendChild(v);
    }
    if (state.update && state.update.version) {
      const banner = rowButton(l.updateAvailable(state.update.version),
        () => send('update-open', ''), false,
        ICON('<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/>'));
      banner.style.background = 'var(--chatdesk-bubble,#382a5e)';
      banner.style.marginTop = '10px';
      panel.appendChild(banner);
    }

    panel.appendChild(heading(l.accounts));
    for (const acct of state.accounts) {
      const row = document.createElement('div');
      row.setAttribute('role', 'button');
      row.tabIndex = 0;
      row.setAttribute('aria-label', acct.name);
      Object.assign(row.style, {
        display: 'flex', alignItems: 'center', gap: '14px',
        padding: '9px 12px', borderRadius: '6px', cursor: 'pointer',
        background: 'transparent', opacity: acct.hibernated ? '.65' : '1',
      });
      const avatar = document.createElement('span');
      Object.assign(avatar.style, {
        width: '40px', height: '40px', borderRadius: '50%', flex: '0 0 auto',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden',
        background: acct.id === state.activeId ? 'var(--chatdesk-bubble,#382a5e)' : '#1d2027',
        border: '2px solid ' + (acct.id === state.activeId
          ? 'var(--chatdesk-accent,#8b5cf6)' : 'transparent'),
        fontWeight: '600', fontSize: '14px',
      });
      const initial = (acct.name || '?').trim().charAt(0).toUpperCase() || '?';
      if (acct.avatar) {
        const img = document.createElement('img');
        img.src = acct.avatar;
        img.alt = '';
        Object.assign(img.style, { width: '100%', height: '100%', objectFit: 'cover', display: 'block' });
        img.onerror = () => { img.remove(); avatar.textContent = initial; };
        avatar.appendChild(img);
      } else avatar.textContent = initial;
      const name = document.createElement('span');
      const phoneLabel = acct.phone ? '+' + acct.phone : '';
      const isDefaultName = /^Account \\d+$/.test(acct.name || '');
      const primary = isDefaultName && phoneLabel ? phoneLabel : acct.name;
      const status = acct.id === state.activeId ? l.active
        : acct.hibernated ? l.hibernated
        : acct.unread > 0 ? l.unread(acct.unread) : l.tap;
      const sub = phoneLabel && primary !== phoneLabel ? phoneLabel + ' \\u00b7 ' + status : status;
      name.innerHTML = '<span></span><span style="display:block;font-size:13px;'
        + 'color:#8696a0;margin-top:1px"></span>';
      name.firstChild.textContent = primary;
      name.lastChild.textContent = sub;
      Object.assign(name.style, {
        flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      });
      const dots = document.createElement('button');
      dots.type = 'button';
      dots.textContent = '···';
      dots.title = l.renameRemove;
      dots.setAttribute('aria-label', l.renameRemove + ': ' + acct.name);
      Object.assign(dots.style, {
        border: '0', background: 'transparent', color: '#a7a7b3',
        cursor: 'pointer', fontSize: '16px', padding: '2px 6px', borderRadius: '6px',
      });
      dots.addEventListener('click', (e) => { e.stopPropagation(); send('menu', acct.id); });
      row.addEventListener('mouseenter', () => { row.style.background = 'rgba(255,255,255,.06)'; });
      row.addEventListener('mouseleave', () => { row.style.background = 'transparent'; });
      row.append(avatar, name, dots);
      const activate = () => { setOpen(false); send('switch', acct.id); };
      row.addEventListener('click', activate);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); }
      });
      panel.appendChild(row);
    }
    panel.appendChild(rowButton(l.add, () => { setOpen(false); send('add', ''); }, false,
      ICON('<path d="M12 5v14M5 12h14"/>')));

    panel.appendChild(heading(l.theme));
    const swatches = document.createElement('div');
    Object.assign(swatches.style, { display: 'flex', gap: '10px', padding: '6px 12px 4px' });
    for (const [name, pair] of Object.entries(ACCENTS)) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.title = name;
      sw.setAttribute('aria-label', name);
      sw.setAttribute('aria-pressed', String(name === accentName));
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
    panel.appendChild(segmented(l.theme, 'themeMode', s.themeMode || 'dark', [
      ['dark', l.themeDark], ['light', l.themeLight], ['system', l.themeSystem],
    ]));
    panel.appendChild(segmented(l.language, 'language', s.language || 'auto', [
      ['auto', l.langAuto], ['en', 'English'], ['de', 'Deutsch'],
    ]));

    panel.appendChild(heading(l.behaviour));
    panel.appendChild(toggleRow(l.startMinimized, 'startMinimized', s.startMinimized));
    panel.appendChild(toggleRow(l.autostart, 'autostart', s.autostart));
    panel.appendChild(toggleRow(l.closeToTray, 'closeToTray', s.closeToTray));
    panel.appendChild(toggleRow(l.notifications, 'notifications', s.notifications));
    panel.appendChild(toggleRow(l.globalShortcut, 'globalShortcut', s.globalShortcut));
    panel.appendChild(segmented(l.hibernate, 'hibernateMinutes', s.hibernateMinutes, [
      [0, l.never], [15, l.minutes(15)], [30, l.minutes(30)], [60, l.minutes(60)],
    ]));

    panel.appendChild(heading(l.privacy));
    panel.appendChild(toggleRow(l.privacyBlur, 'privacyBlur', s.privacyBlur));
    panel.appendChild(toggleRow(l.hideMetaAI, 'hideMetaAI', s.hideMetaAI));
    panel.appendChild(toggleRow(l.hideStatus, 'hideStatus', s.hideStatus));
    panel.appendChild(toggleRow(l.hideChannels, 'hideChannels', s.hideChannels));

    panel.appendChild(heading(l.downloads));
    panel.appendChild(rowButton(l.downloadDir, () => send('download-dir', ''), false,
      ICON('<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16"/>'),
      s.downloadDir || l.downloadDefault));

    panel.appendChild(heading(l.chatList));
    panel.appendChild(rowButton(l.resetWidth, () => {
      try { localStorage.removeItem('chatdesk-pane-width-v2'); } catch {}
      setOpen(false);
      send('reload', '');
    }, false, ICON('<path d="M4 6h16M4 12h10M4 18h16"/>')));

    panel.appendChild(heading(l.app));
    panel.appendChild(toggleRow(l.checkUpdates, 'checkUpdates', s.checkUpdates));
    panel.appendChild(rowButton(l.updates, () => send('update-check', ''), false,
      ICON('<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>')));
    const diag = rowButton(l.diagnostics, () => {
      send('diagnostics', '');
      diag.children[diag.children.length - 1].firstChild.textContent = l.copied;
      setTimeout(() => window.__chatdeskSetAccounts(lastState), 1500);
    }, false, ICON('<path d="M8 8h12v12H8zM4 16V4h12"/>'));
    panel.appendChild(diag);
    panel.appendChild(rowButton(l.reload, () => { setOpen(false); send('reload', ''); }, false,
      ICON('<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/>')));
    panel.appendChild(rowButton(l.quit, () => send('quit', ''), true,
      ICON('<path d="M9 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3M16 17l5-5-5-5M21 12H9"/>')));
  };
})();
`;

module.exports = { ACCOUNT_SCRIPT };
