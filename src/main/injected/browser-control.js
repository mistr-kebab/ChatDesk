// Browser-control ("You're in control") view expansion.
//
// When Milo hands Antonio control of the agent browser inside
// WhatsApp, the takeover view renders as a small centered viewport
// with huge black margins in the conversation pane (designed for a
// phone-width surface). Antonio wants it to fill the pane.
//
// Two layers, because we don't know which side constrains it:
// 1. BROWSER_CONTROL_SCRIPT runs in the WhatsApp main frame. If the
//    takeover UI is in the WhatsApp DOM, or its iframe element is
//    the constrained box, expand that element and its wrappers to
//    fill the conversation column.
// 2. FRAME_EXPAND_SCRIPT is injected by the main process into
//    subframes (Electron can script cross-origin frames). If the
//    takeover page itself constrains the viewport, expand it there.
//
// Both only act when the takeover texts are present (or, main frame
// only, a large agent.meta.ai iframe), and undo their inline styles
// when the view goes away, so normal WhatsApp layout, the divider,
// settings and the connect screen are untouched.

// Shared expand logic, stringified into both scripts. `root` is the
// element to stop climbing at (exclusive). Returns styled elements.
const EXPAND_FN = `
  function __cdExpand(viewport, stopAt) {
    var styled = [];
    function set(el, prop, val) {
      el.style.setProperty(prop, val, 'important');
      if (styled.indexOf(el) === -1) styled.push(el);
    }
    set(viewport, 'width', '100%');
    set(viewport, 'height', '100%');
    set(viewport, 'max-width', 'none');
    set(viewport, 'max-height', 'none');
    set(viewport, 'object-fit', 'contain');
    set(viewport, 'flex', '1 1 auto');
    set(viewport, 'min-height', '0');
    set(viewport, 'min-width', '0');
    var el = viewport.parentElement;
    while (el && el !== stopAt && el !== document.body
        && el !== document.documentElement) {
      set(el, 'width', '100%');
      set(el, 'max-width', 'none');
      set(el, 'flex', '1 1 auto');
      set(el, 'min-height', '0');
      set(el, 'min-width', '0');
      set(el, 'margin-left', '0');
      set(el, 'margin-right', '0');
      var cs = getComputedStyle(el);
      if (cs.display === 'flex') {
        set(el, 'align-items', 'stretch');
        if (cs.flexDirection === 'column') set(el, 'height', '100%');
      }
      el = el.parentElement;
    }
    return styled;
  }
  function __cdClear(styled) {
    var props = ['width', 'height', 'max-width', 'max-height',
      'object-fit', 'flex', 'min-height', 'min-width',
      'margin-left', 'margin-right', 'align-items'];
    (styled || []).forEach(function (el) {
      props.forEach(function (p) { el.style.removeProperty(p); });
    });
  }
  function __cdLargestViewport() {
    var best = null, bestArea = 0;
    document.querySelectorAll('canvas, video, iframe, img')
      .forEach(function (el) {
        var r = el.getBoundingClientRect();
        var area = r.width * r.height;
        if (r.width > 240 && r.height > 160 && area > bestArea) {
          best = el; bestArea = area;
        }
      });
    return best;
  }
  function __cdIsControl() {
    var t = document.body ? (document.body.innerText || '') : '';
    return /Return control|Stop task/.test(t)
      && /in control/.test(t);
  }
`;

const BROWSER_CONTROL_SCRIPT = `
(() => {
  if (window.__chatdeskBrowserControlV1) return;
  window.__chatdeskBrowserControlV1 = true;
  ${EXPAND_FN}
  var styled = [];
  function conversationColumn() {
    var side = document.getElementById('side');
    if (!side) return null;
    var pane = side.parentElement;
    var two = pane && pane.parentElement;
    if (!two) return null;
    for (var i = 0; i < two.children.length; i++) {
      var child = two.children[i];
      if (child === pane) continue;
      var r = child.getBoundingClientRect();
      if (r.width > 200 && r.left >= pane.getBoundingClientRect().right - 2) {
        return child;
      }
    }
    return null;
  }
  function apply() {
    if (document.hidden) return;
    var viewport = null;
    if (__cdIsControl()) {
      viewport = __cdLargestViewport();
    } else {
      // Cross-origin takeover page: texts live in the subframe, but
      // the iframe box in this frame may be the constrained part.
      document.querySelectorAll('iframe').forEach(function (f) {
        var src = f.src || '';
        var r = f.getBoundingClientRect();
        if (/agent\\.meta\\.ai|meta\\.ai|hatch/.test(src)
            && r.width > 240 && r.height > 160) viewport = f;
      });
    }
    if (!viewport) {
      if (styled.length) { __cdClear(styled); styled = []; }
      return;
    }
    var conv = conversationColumn();
    var r = viewport.getBoundingClientRect();
    // Already filling the pane: nothing to do.
    if (conv && r.width >= conv.getBoundingClientRect().width - 24
        && r.height >= window.innerHeight * 0.6) return;
    __cdClear(styled);
    // Stop climbing at the conversation column itself so the
    // divider / pane flex layout is never touched.
    styled = __cdExpand(viewport, conv);
  }
  new MutationObserver(function () { apply(); })
    .observe(document.documentElement, { childList: true, subtree: true });
  setInterval(apply, 1000);
  window.addEventListener('resize', apply);
  apply();
})();
`;

const FRAME_EXPAND_SCRIPT = `
(() => {
  if (window.__chatdeskFrameExpandV1) return;
  window.__chatdeskFrameExpandV1 = true;
  ${EXPAND_FN}
  var styled = [];
  var style = document.createElement('style');
  style.id = 'chatdesk-browser-control-css';
  style.textContent = 'html,body{height:100%!important;width:100%!important;'
    + 'margin:0!important}body *{max-width:none!important}'
    + 'canvas,video,iframe{width:100%!important;height:100%!important;'
    + 'object-fit:contain!important}';
  function apply() {
    if (!__cdIsControl()) {
      if (style.isConnected) style.remove();
      if (styled.length) { __cdClear(styled); styled = []; }
      return;
    }
    if (!style.isConnected) document.documentElement.appendChild(style);
    var viewport = __cdLargestViewport();
    if (!viewport) return;
    var r = viewport.getBoundingClientRect();
    if (r.width >= window.innerWidth - 24
        && r.height >= window.innerHeight * 0.6) return;
    __cdClear(styled);
    styled = __cdExpand(viewport, null);
  }
  new MutationObserver(function () { apply(); })
    .observe(document.documentElement, { childList: true, subtree: true });
  setInterval(apply, 1000);
  window.addEventListener('resize', apply);
  apply();
})();
`;

module.exports = { BROWSER_CONTROL_SCRIPT, FRAME_EXPAND_SCRIPT };
