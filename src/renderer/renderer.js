// Splash status text + theme accent. Main process sends milestones
// (with the accent picked in settings); the splash window is closed
// entirely once WhatsApp is ready.
const status = document.getElementById('loader-status');
const HEX = /^#[0-9a-f]{6}$/i;
if (window.chatdesk && window.chatdesk.onProgress) {
  window.chatdesk.onProgress(({ text, accent, bubble }) => {
    if (text) status.textContent = text;
    if (HEX.test(accent || '')) {
      document.documentElement.style.setProperty('--accent', accent);
    }
    if (HEX.test(bubble || '')) {
      document.documentElement.style.setProperty('--bubble', bubble);
    }
  });
}
