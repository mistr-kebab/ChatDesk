const wa = document.getElementById('wa');
const loading = document.getElementById('wa-loading');
const fill = document.getElementById('loader-fill');
const status = document.getElementById('loader-status');

let progress = 8;
let finished = false;

function setProgress(value, text) {
  progress = Math.max(progress, Math.min(value, 100));
  fill.style.width = `${progress}%`;
  if (text) status.textContent = text;
}

function finishLoading() {
  if (finished) return;
  finished = true;
  setProgress(100, 'Ready');
  setTimeout(() => {
    loading.classList.add('done');
    // Keyboard focus into WhatsApp so typing works immediately.
    wa.focus();
  }, 180);
}

// Creep forward while WhatsApp boots; real milestones jump it ahead.
const creep = setInterval(() => {
  if (finished || progress >= 88) return;
  setProgress(progress + 2);
}, 450);

wa.addEventListener('did-start-loading', () => setProgress(24, 'Connecting…'));
wa.addEventListener('dom-ready', () => {
  setProgress(58, 'Loading your chats…');
  wa.focus();
  // WhatsApp's own boot screen runs after dom-ready; wait until the
  // chat UI (or QR screen) is actually in the DOM before fading out.
  const started = Date.now();
  const poll = setInterval(async () => {
    try {
      const ready = await wa.executeJavaScript(
        `!!(document.querySelector('[aria-label="Chat list"]')`
        + ` || document.querySelector('[data-testid="chat-list"]')`
        + ` || document.querySelector('canvas[aria-label*="Scan"]')`
        + ` || document.querySelector('[contenteditable="true"]'))`,
      );
      if (ready) {
        clearInterval(poll);
        clearInterval(creep);
        finishLoading();
        return;
      }
    } catch { /* guest not ready yet */ }
    if (Date.now() - started > 30000) {
      clearInterval(poll);
      clearInterval(creep);
      finishLoading(); // never trap the user behind the loader
    }
  }, 500);
});
wa.addEventListener('did-finish-load', () => setProgress(82, 'Almost there…'));
wa.addEventListener('did-fail-load', (e) => {
  if (e.errorCode === -3) return; // aborted (redirects) are normal
  setProgress(24, 'Connection hiccup — retrying…');
  setTimeout(() => { try { wa.reload(); } catch { /* noop */ } }, 2500);
});

wa.addEventListener('page-title-updated', (e) => {
  const m = /\((\d+)\)/.exec(e.title || '');
  window.chatdesk.setBadge(m ? Number(m[1]) : 0);
});
// External links inside WhatsApp open in the system browser via main handler.
wa.addEventListener('new-window', (e) => { e.preventDefault(); window.open(e.url); });
