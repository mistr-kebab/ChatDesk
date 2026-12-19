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
  gear.type = 'button';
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
    padding: '0', outline: 'none', transition: 'bottom .25s ease, background .12s, color .12s',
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
    // gear.contains: clicks land on the SVG inside the gear,
    // not the button itself; without this the capture handler
    // closed the panel and the gear handler reopened it.
    if (open && !panel.contains(e.target) && !gear.contains(e.target)) setOpen(false);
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

module.exports = { ACCOUNT_SCRIPT };
