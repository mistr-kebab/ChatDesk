const wa = document.getElementById('wa');
const loading = document.getElementById('wa-loading');

wa.addEventListener('did-finish-load', () => loading.classList.add('done'));
wa.addEventListener('page-title-updated', (e) => {
  const m = /\((\d+)\)/.exec(e.title || '');
  window.chatdesk.setBadge(m ? Number(m[1]) : 0);
});
// External links inside WhatsApp open in the system browser via main handler.
wa.addEventListener('new-window', (e) => { e.preventDefault(); window.open(e.url); });
