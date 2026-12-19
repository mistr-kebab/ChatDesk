const { getTitlebarIconUri } = require('../icon');

// Custom titlebar (unreleased): frameless window, injected 38px
// charcoal bar replacing the OS minimize/maximize/close buttons.
// Drag via -webkit-app-region, buttons talk to main over the same
// console.log bridge as the account pill (no preload on purpose).
// WhatsApp content shifts down: #app gets margin-top + reduced
// height. Close still hides to tray (existing close handler).
function titlebarScript(account, locale = 'en') {
  const labels = locale === 'de'
    ? { minimize: 'Minimieren', maximize: 'Maximieren', restore: 'Wiederherstellen', close: 'Schließen' }
    : { minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close' };
  const labelsJson = JSON.stringify(labels);
  const nameJson = JSON.stringify(account.name)
    .replace(/`/g, '\\u0060').replace(/\$/g, '\\u0024');
  const iconJson = JSON.stringify(getTitlebarIconUri());
  return `
(() => {
  if (window.__chatdeskTitlebarV2) {
    if (window.__chatdeskSetTitle) {
      window.__chatdeskSetTitle(${nameJson});
    }
    return;
  }
  window.__chatdeskTitlebarV2 = true;
  const LABELS = ${labelsJson};
  const oldBar = document.getElementById('chatdesk-titlebar');
  if (oldBar) oldBar.remove();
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
  const iconUri = ${iconJson};
  let dot;
  if (iconUri) {
    dot = document.createElement('img');
    dot.src = iconUri;
    dot.alt = '';
    dot.draggable = false;
    Object.assign(dot.style, {
      width: '18px', height: '18px', display: 'block',
      flex: '0 0 auto', pointerEvents: 'none',
    });
  } else {
    dot = document.createElement('span');
    Object.assign(dot.style, {
      width: '18px', height: '18px', borderRadius: '6px 6px 6px 2px',
      background: 'var(--chatdesk-bubble,#382a5e)',
      border: '1px solid var(--chatdesk-accent,#8b5cf6)',
      display: 'inline-block', flex: '0 0 auto',
    });
  }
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
  for (const action of ['minimize', 'maximize', 'close']) {
    const title = LABELS[action];
    const b = document.createElement('button');
    b.innerHTML = ICONS[action];
    b.title = title;
    b.type = 'button';
    b.setAttribute('aria-label', title);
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
    buttons.maximize.title = max ? LABELS.restore : LABELS.maximize;
    buttons.maximize.setAttribute('aria-label', buttons.maximize.title);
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

module.exports = { titlebarScript };
