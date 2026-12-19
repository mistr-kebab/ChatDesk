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
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', 'Resize chat list');
  handle.tabIndex = 0;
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

  handle.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const current = width || (cols ? Math.round(cols.pane.getBoundingClientRect().width) : 380);
    width = Math.max(MIN, Math.min(MAX, current + (e.key === 'ArrowRight' ? 16 : -16)));
    localStorage.setItem(KEY, String(width));
    apply();
    window.dispatchEvent(new Event('resize'));
  });
  apply();
  // Slower poll + hidden pause; resize events cover most relayouts.
  setInterval(() => { if (!document.hidden) apply(); }, 2000);
  window.addEventListener('resize', apply);
  // One relayout nudge after cleanup so clipped rows/badge/footer
  // re-render at the real pane width.
  setTimeout(() => window.dispatchEvent(new Event('resize')), 400);
})();
`;

module.exports = { DIVIDER_SCRIPT };
