const wa = document.getElementById('wa');
const loading = document.getElementById('wa-loading');
const panel = document.getElementById('panel');
const chat = document.getElementById('chat');
const input = document.getElementById('input');

wa.addEventListener('did-finish-load', () => loading.classList.add('done'));
wa.addEventListener('page-title-updated', (e) => {
  const m = /\((\d+)\)/.exec(e.title || '');
  window.chatdesk.setBadge(m ? Number(m[1]) : 0);
});
// External links inside WhatsApp open in the system browser via main handler.
wa.addEventListener('new-window', (e) => { e.preventDefault(); window.open(e.url); });

// Milo panel is hidden by default; Ctrl+M is the only way in/out.
// Main process forwards Ctrl+M even while WhatsApp has focus.
function togglePanel(show) {
  const willShow = show !== undefined ? show : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !willShow);
  if (willShow) input.focus();
}
document.getElementById('btn-hide').onclick = () => togglePanel(false);
window.chatdesk.onTogglePanel(() => togglePanel());
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') { e.preventDefault(); togglePanel(); }
  if (e.key === 'Escape' && !panel.classList.contains('hidden')) togglePanel(false);
});

// --- Milo panel ---
const cfg = {
  get endpoint() { return localStorage.getItem('milo:endpoint') || ''; },
  get model() { return localStorage.getItem('milo:model') || ''; },
  get key() { return localStorage.getItem('milo:key') || ''; },
};
const settings = document.getElementById('settings');
const elEndpoint = document.getElementById('cfg-endpoint');
const elModel = document.getElementById('cfg-model');
const elKey = document.getElementById('cfg-key');
elEndpoint.value = cfg.endpoint; elModel.value = cfg.model; elKey.value = cfg.key;
document.getElementById('btn-settings').onclick = () => { settings.hidden = !settings.hidden; };
document.getElementById('btn-save').onclick = () => {
  localStorage.setItem('milo:endpoint', elEndpoint.value.trim());
  localStorage.setItem('milo:model', elModel.value.trim());
  localStorage.setItem('milo:key', elKey.value.trim());
  document.getElementById('save-note').textContent = 'Saved.';
  setTimeout(() => { document.getElementById('save-note').textContent = ''; }, 2000);
};

const history = [];
function addMsg(role, text) {
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.textContent = text;
  chat.appendChild(div);
  chat.scrollTop = chat.scrollHeight;
  return div;
}

if (!cfg.endpoint) {
  addMsg('system', 'Milo is not connected yet. Open Settings and set an endpoint URL ' +
    '(any OpenAI-compatible chat endpoint). Your key, if any, stays on this machine.');
} else {
  addMsg('system', 'Milo connected. Ask anything.');
}

async function send() {
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  addMsg('user', text);
  if (!cfg.endpoint) {
    addMsg('error', 'No endpoint set. Open Settings above and add one first.');
    return;
  }
  history.push({ role: 'user', content: text });
  const pending = addMsg('assistant', '…');
  try {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}),
      },
      body: JSON.stringify({
        ...(cfg.model ? { model: cfg.model } : {}),
        messages: history,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const reply = data?.choices?.[0]?.message?.content || data?.reply || data?.text || '';
    if (!reply) throw new Error('Empty reply from endpoint');
    pending.textContent = reply;
    history.push({ role: 'assistant', content: reply });
  } catch (err) {
    pending.className = 'msg error';
    pending.textContent = `Could not reach Milo endpoint: ${err.message}`;
    history.pop();
  }
  chat.scrollTop = chat.scrollHeight;
}
document.getElementById('btn-send').onclick = send;
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
