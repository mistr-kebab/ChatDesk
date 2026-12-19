// Splash status text. Main process sends milestones; the splash
// window is closed entirely once WhatsApp is ready.
const status = document.getElementById('loader-status');
if (window.chatdesk && window.chatdesk.onProgress) {
  window.chatdesk.onProgress(({ text }) => {
    if (text) status.textContent = text;
  });
}
