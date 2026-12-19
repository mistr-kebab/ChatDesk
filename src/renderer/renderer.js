// Loading screen progress. Main process sends milestones; this
// view is removed entirely once WhatsApp is ready.
const fill = document.getElementById('loader-fill');
const status = document.getElementById('loader-status');
let progress = 8;

function setProgress(value, text) {
  progress = Math.max(progress, Math.min(value, 100));
  fill.style.width = `${progress}%`;
  if (text) status.textContent = text;
}

// Creep forward while WhatsApp boots; real milestones jump it ahead.
setInterval(() => {
  if (progress < 88) setProgress(progress + 2);
}, 450);

if (window.chatdesk && window.chatdesk.onProgress) {
  window.chatdesk.onProgress(({ value, text }) => setProgress(value, text));
}
