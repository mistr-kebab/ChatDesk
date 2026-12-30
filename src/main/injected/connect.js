const { getTitlebarIconUri } = require('../icon');

// Custom connect screen: WhatsApp's own QR landing page stays
// loaded underneath (it owns the linking session), we just copy
// its QR canvas into our themed overlay and keep copying as
// WhatsApp rotates the code. Expired-code reload button is
// auto-clicked; "link with phone number" drives WhatsApp's
// native flow underneath and scrapes the 8-character code back
// into the overlay, revealing the native form if that fails.
// Overlay only shows while logged out; chat list = hide.
function connectScript(locale = 'en') {
  const iconJson = JSON.stringify(getTitlebarIconUri());
  const de = locale === 'de';
  const T = de ? {
    title: 'WhatsApp verbinden',
    sub: 'Scanne den Code mit deinem Handy, um dieses Konto zu verknüpfen. Deine Chats bleiben Ende-zu-Ende-verschlüsselt.',
    step1: 'Öffne <b>WhatsApp</b> auf deinem Handy',
    step2: 'Gehe zu <b>Einstellungen &gt; Verknüpfte Geräte</b>',
    step3: 'Tippe auf <b>Gerät verknüpfen</b> und richte die Kamera auf den Code',
    phoneBtn: 'Stattdessen mit Telefonnummer verknüpfen',
    phoneTitle: 'Mit Telefonnummer verknüpfen',
    phoneSub: 'Gib deine Nummer mit Ländervorwahl ein und tippe dann den Code, den wir dir zeigen, in WhatsApp auf deinem Handy unter <b>Verknüpfte Geräte</b> ein.',
    getCode: 'Code erhalten', qrBack: 'Stattdessen QR-Code nutzen',
    preparing: 'Code wird vorbereitet\u2026', waiting: 'Warten auf Scan\u2026',
    expired: 'Code abgelaufen \u2014 wird aktualisiert\u2026',
    back: 'Zurück zu ChatDesk verbinden',
    phoneError: 'Gib deine vollständige Nummer mit Ländervorwahl ein, z. B. +49 170 1234567.',
    phoneFail: 'Code konnte hier nicht erstellt werden \u2014 schließe es im WhatsApp-Formular ab.',
    getting: 'Code wird erstellt\u2026', newCode: 'Neuen Code erhalten',
    qrAlt: 'QR-Code zum Verknüpfen von WhatsApp',
  } : {
    title: 'Connect WhatsApp',
    sub: 'Scan the code with your phone to link this account. Your chats stay end-to-end encrypted.',
    step1: 'Open <b>WhatsApp</b> on your phone',
    step2: 'Go to <b>Settings &gt; Linked devices</b>',
    step3: 'Tap <b>Link a device</b> and point your camera at the code',
    phoneBtn: 'Link with phone number instead',
    phoneTitle: 'Link with phone number',
    phoneSub: 'Enter your number with country code, then type the code we show you into WhatsApp on your phone under <b>Linked devices</b>.',
    getCode: 'Get code', qrBack: 'Use QR code instead',
    preparing: 'Preparing your code\u2026', waiting: 'Waiting for scan\u2026',
    expired: 'Code expired \u2014 refreshing\u2026',
    back: 'Back to ChatDesk connect',
    phoneError: 'Enter your full number with country code, like +49 170 1234567.',
    phoneFail: 'Could not get a code here \u2014 finish in the WhatsApp form instead.',
    getting: 'Getting code\u2026', newCode: 'Get a new code',
    qrAlt: 'WhatsApp linking QR code',
  };
  const tJson = JSON.stringify(T);
  return `
(() => {
  if (window.__chatdeskConnectV1) return;
  window.__chatdeskConnectV1 = true;
  const T = ${tJson};

  const style = document.createElement('style');
  style.textContent = [
    '#chatdesk-connect{position:fixed;inset:38px 0 0 0;z-index:9990;',
    'display:none;align-items:center;justify-content:center;overflow:hidden;',
    'background:radial-gradient(1100px 700px at 15% 0%,rgba(139,92,246,.20),transparent 60%),',
    'radial-gradient(900px 650px at 90% 100%,rgba(139,92,246,.16),transparent 60%),#0a0a0d;',
    'color:#ececf1;font-family:inherit}',
    '#chatdesk-connect.cd-open{display:flex}',
    '.cd-blob{position:absolute;border-radius:50%;filter:blur(46px) saturate(1.5);',
    'pointer-events:none;will-change:transform}',
    '.cd-blob-a{width:640px;height:640px;left:-160px;top:-220px;opacity:.62;',
    'background:radial-gradient(circle at 35% 35%,',
    'var(--chatdesk-accent,#8b5cf6),transparent 65%);',
    'animation:cd-drift-a 13s ease-in-out infinite alternate}',
    '.cd-blob-b{width:560px;height:560px;right:-140px;bottom:-240px;opacity:.52;',
    'background:radial-gradient(circle at 60% 40%,',
    'var(--chatdesk-accent,#8b5cf6),transparent 62%);',
    'animation:cd-drift-b 16s ease-in-out infinite alternate}',
    '.cd-blob-c{width:420px;height:420px;right:16%;top:-180px;opacity:.42;',
    'background:radial-gradient(circle at 50% 50%,',
    'var(--chatdesk-accent,#8b5cf6),transparent 65%);',
    'animation:cd-drift-a 11s ease-in-out infinite alternate-reverse}',
    '.cd-blob-d{width:340px;height:340px;left:28%;bottom:-190px;opacity:.36;',
    'background:radial-gradient(circle at 50% 50%,',
    'var(--chatdesk-bubble,#382a5e),transparent 60%);',
    'animation:cd-drift-b 14s ease-in-out infinite alternate-reverse}',
    '.cd-ring{position:absolute;border-radius:50%;pointer-events:none;',
    'border:1.5px solid var(--chatdesk-accent,#8b5cf6);opacity:.28}',
    '.cd-ring-a{width:520px;height:520px;right:-170px;top:-210px;',
    'animation:cd-ring-drift 18s ease-in-out infinite alternate}',
    '.cd-ring-b{width:300px;height:300px;left:-110px;bottom:-130px;opacity:.20;',
    'animation:cd-ring-drift 15s ease-in-out infinite alternate-reverse}',
    '@keyframes cd-ring-drift{from{transform:translate(0,0) scale(1)}',
    'to{transform:translate(-70px,80px) scale(1.12)}}',
    '@keyframes cd-drift-a{from{transform:translate(0,0) scale(1)}',
    'to{transform:translate(170px,120px) scale(1.22)}}',
    '@keyframes cd-drift-b{from{transform:translate(0,0) scale(1.1)}',
    'to{transform:translate(-160px,-130px) scale(.88)}}',
    '@media (prefers-reduced-motion:reduce){.cd-blob,.cd-ring{animation:none}}',
    '.cd-card{position:relative;display:flex;gap:44px;align-items:center;',
    'max-width:760px;margin:24px;padding:40px 44px;border-radius:16px;',
    'background:rgba(17,17,20,.82);border:1px solid rgba(255,255,255,.07);',
    'box-shadow:0 24px 60px rgba(0,0,0,.5);backdrop-filter:blur(14px)}',
    '.cd-brand{display:flex;align-items:center;gap:9px;font-size:14px;',
    'font-weight:600;color:#ececf1;margin-bottom:22px}',
    '.cd-brand img{width:22px;height:22px;display:block}',
    '.cd-title{font-size:27px;font-weight:650;line-height:1.2;margin:0 0 10px}',
    '.cd-sub{font-size:14px;line-height:1.55;color:#a7adb5;margin:0 0 24px}',
    '.cd-steps{margin:0;padding:0;list-style:none;counter-reset:cd-step}',
    '.cd-steps li{counter-increment:cd-step;display:flex;gap:12px;',
    'align-items:flex-start;font-size:14px;line-height:1.5;color:#d6d9de;',
    'margin-bottom:14px}',
    '.cd-steps li::before{content:counter(cd-step);flex:0 0 auto;',
    'width:22px;height:22px;border-radius:50%;display:flex;',
    'align-items:center;justify-content:center;font-size:12px;font-weight:650;',
    'color:#fff;background:var(--chatdesk-accent,#8b5cf6);margin-top:1px}',
    '.cd-steps b{color:#fff;font-weight:600}',
    '.cd-qr-wrap{flex:0 0 auto;text-align:center}',
    '.cd-qr{background:#fff;border-radius:14px;padding:14px;width:264px;',
    'height:264px;box-sizing:border-box;display:flex;align-items:center;',
    'justify-content:center;box-shadow:0 0 0 1px rgba(255,255,255,.08),',
    '0 18px 44px rgba(0,0,0,.45)}',
    '.cd-qr img{width:236px;height:236px;display:block}',
    '.cd-qr .cd-wait{width:26px;height:26px;border-radius:50%;',
    'border:3px solid #e3e3e8;border-top-color:var(--chatdesk-accent,#8b5cf6);',
    'animation:cd-spin .8s linear infinite}',
    '@keyframes cd-spin{to{transform:rotate(360deg)}}',
    '.cd-status{font-size:12.5px;color:#8b9096;margin-top:14px;min-height:16px}',
    '.cd-actions{margin-top:26px;display:flex;gap:10px;flex-wrap:wrap}',
    '.cd-btn{border:1px solid rgba(255,255,255,.14);background:transparent;',
    'color:#ececf1;border-radius:8px;padding:9px 15px;font-size:13.5px;',
    'font-weight:550;cursor:pointer;font-family:inherit;',
    'transition:background .12s,border-color .12s}',
    '.cd-btn:hover{background:rgba(255,255,255,.07);',
    'border-color:rgba(255,255,255,.24)}',
    '.cd-btn-primary{background:var(--chatdesk-accent,#8b5cf6);',
    'border-color:transparent;color:#fff}',
    '.cd-btn-primary:hover{background:var(--chatdesk-accent,#8b5cf6);',
    'filter:brightness(1.12)}',
    '.cd-phone{display:none}',
    '.cd-phone.cd-open{display:block}',
    '.cd-qr-mode.cd-hidden{display:none}',
    '.cd-input{width:100%;box-sizing:border-box;padding:11px 13px;',
    'background:#1d2027;border:1px solid #2a2f36;border-radius:8px;',
    'color:#ececf1;font-size:15px;outline:none;font-family:inherit;',
    'margin-bottom:12px}',
    '.cd-input:focus{border-color:var(--chatdesk-accent,#8b5cf6)}',
    '.cd-code{font-size:34px;font-weight:700;letter-spacing:4px;',
    'color:#fff;background:#1d2027;border:1px solid rgba(255,255,255,.1);',
    'border-radius:12px;padding:20px 10px;text-align:center;margin:6px 0 14px;',
    'user-select:text}',
    '.cd-error{font-size:13px;color:#f87171;min-height:17px;margin-bottom:8px}',
    '#chatdesk-connect-chip{position:fixed;left:64px;bottom:16px;z-index:9990;',
    'display:none;border:1px solid rgba(255,255,255,.16);',
    'background:rgba(17,17,20,.9);color:#ececf1;border-radius:8px;',
    'padding:9px 14px;font-size:13px;font-weight:550;cursor:pointer;',
    'font-family:inherit}',
    '@media (max-width:820px){.cd-card{flex-direction:column;gap:28px;',
    'padding:32px 28px;max-height:calc(100% - 48px);overflow:auto}}',
  ].join('');
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'chatdesk-connect';
  const iconUri = ${iconJson};
  root.innerHTML = '<div class="cd-blob cd-blob-a"></div>'
    + '<div class="cd-blob cd-blob-b"></div>'
    + '<div class="cd-blob cd-blob-c"></div>'
    + '<div class="cd-blob cd-blob-d"></div>'
    + '<div class="cd-ring cd-ring-a"></div>'
    + '<div class="cd-ring cd-ring-b"></div>'
    + '<div class="cd-card"><div>'
    + '<div class="cd-brand">'
    + (iconUri ? '<img alt="" src="' + iconUri + '">' : '')
    + '<span>ChatDesk</span></div>'
    + '<div class="cd-qr-mode" id="cd-qr-mode">'
    + '<h1 class="cd-title">' + T.title + '</h1>'
    + '<p class="cd-sub">' + T.sub + '</p>'
    + '<ol class="cd-steps">'
    + '<li><span>' + T.step1 + '</span></li>'
    + '<li><span>' + T.step2 + '</span></li>'
    + '<li><span>' + T.step3 + '</span></li></ol>'
    + '<div class="cd-actions">'
    + '<button class="cd-btn" id="cd-phone-btn">'
    + T.phoneBtn + '</button>'
    + '</div></div>'
    + '<div class="cd-phone" id="cd-phone-mode">'
    + '<h1 class="cd-title">' + T.phoneTitle + '</h1>'
    + '<p class="cd-sub">' + T.phoneSub + '</p>'
    + '<input class="cd-input" id="cd-phone-input" type="tel" '
    + 'autocomplete="tel" aria-label="Phone number" placeholder="+49 170 1234567">'
    + '<div class="cd-error" id="cd-phone-error"></div>'
    + '<div class="cd-code" id="cd-phone-code" style="display:none"></div>'
    + '<div class="cd-actions" style="margin-top:4px">'
    + '<button class="cd-btn cd-btn-primary" id="cd-phone-go">' + T.getCode + '</button>'
    + '<button class="cd-btn" id="cd-qr-back">' + T.qrBack + '</button>'
    + '</div></div>'
    + '</div>'
    + '<div class="cd-qr-wrap" id="cd-qr-wrap">'
    + '<div class="cd-qr"><div class="cd-wait" id="cd-qr-wait"></div>'
    + '<img id="cd-qr-img" alt="' + T.qrAlt + '" '
    + 'style="display:none"></div>'
    + '<div class="cd-status" id="cd-status">' + T.preparing + '</div>'
    + '</div></div>';
  document.body.appendChild(root);

  const chip = document.createElement('button');
  chip.id = 'chatdesk-connect-chip';
  chip.textContent = T.back;
  document.body.appendChild(chip);

  const $ = (id) => document.getElementById(id);
  const qrImg = $('cd-qr-img');
  const qrWait = $('cd-qr-wait');
  const status = $('cd-status');
  let mode = 'qr'; // qr | phone | native (native form revealed)
  let lastQr = '';
  let phoneTimer = null;

  const loggedIn = () => {
    const el = document.querySelector(
      '[aria-label="Chat list"],[data-testid="chat-list"]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.display !== 'none'
      && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
  };
  const qrCanvas = () => document.querySelector(
    'canvas[aria-label*="Scan"],[data-ref] canvas,canvas');
  const onLanding = () => {
    if (qrCanvas() || document.querySelector('[data-ref]')) return true;
    const text = document.body ? document.body.innerText : '';
    return /linked devices|log into whatsapp|use whatsapp on your/i.test(text);
  };
  // Native WhatsApp buttons only: never our own injected UI.
  // (The settings panel's "Reload ChatDesk" button matches the
  // expired-QR reload label below, so without this the tick
  // auto-clicked it and settings closed itself ~0.5s after
  // opening on the login screen.)
  const nativeButtons = () => [...document.querySelectorAll(
    'button,[role="button"]')].filter((el) => !root.contains(el)
    && !el.closest('[id^="chatdesk-"]'));
  const reloadButton = () => nativeButtons().find((el) => {
    const label = (el.getAttribute('aria-label') || '') + ' '
      + (el.textContent || '');
    return /reload|refresh|click to/i.test(label)
      && el.offsetParent !== null;
  });

  function setStatus(text) {
    if (status.textContent !== text) status.textContent = text;
  }

  function copyQr() {
    const canvas = qrCanvas();
    if (!canvas || !canvas.width) return false;
    try {
      const url = canvas.toDataURL('image/png');
      if (url && url !== lastQr) {
        lastQr = url;
        qrImg.src = url;
      }
      qrImg.style.display = 'block';
      qrWait.style.display = 'none';
      return true;
    } catch { return false; }
  }

  // On the login screen there's no icon rail/avatar under the
  // gear, so drop it to the very bottom-left corner; in the app
  // it sits above the avatar (bottom:110px, set in settings.js).
  function placeGear(onLogin) {
    const gear = document.getElementById('chatdesk-settings-gear');
    if (gear) gear.style.bottom = onLogin ? '16px' : '110px';
  }

  function tick() {
    if (loggedIn()) {
      placeGear(false);
      root.classList.remove('cd-open');
      chip.style.display = 'none';
      if (mode === 'native') mode = 'qr';
      return;
    }
    if (mode === 'native') {
      placeGear(true);
      root.classList.remove('cd-open');
      chip.style.display = 'block';
      return;
    }
    if (!onLanding()) {
      placeGear(false);
      root.classList.remove('cd-open');
      return;
    }
    placeGear(true);
    root.classList.add('cd-open');
    chip.style.display = 'none';
    if (mode !== 'qr') return;
    const reload = reloadButton();
    if (reload) {
      setStatus(T.expired);
      if (!reload.dataset.cdClicked) {
        reload.dataset.cdClicked = '1';
        setTimeout(() => { try { reload.click(); } catch {} }, 500);
      }
      return;
    }
    if (copyQr()) setStatus(T.waiting);
    else setStatus(T.preparing);
  }

  function showPhone() {
    mode = 'phone';
    $('cd-qr-mode').classList.add('cd-hidden');
    $('cd-phone-mode').classList.add('cd-open');
    $('cd-qr-wrap').style.display = 'none';
    $('cd-phone-input').focus();
  }
  function showQr() {
    mode = 'qr';
    $('cd-phone-mode').classList.remove('cd-open');
    $('cd-qr-mode').classList.remove('cd-hidden');
    $('cd-qr-wrap').style.display = '';
    tick();
  }
  function revealNative() {
    mode = 'native';
    root.classList.remove('cd-open');
    chip.style.display = 'block';
  }

  function phoneError(text) {
    $('cd-phone-error').textContent = text;
  }

  function drivePhoneFlow(number) {
    const linkBtn = nativeButtons().find((el) =>
      /phone number/i.test(el.textContent || ''));
    if (linkBtn) { try { linkBtn.click(); } catch {} }
    const started = Date.now();
    let stage = 'input';
    clearInterval(phoneTimer);
    phoneTimer = setInterval(() => {
      if (loggedIn()) { clearInterval(phoneTimer); return; }
      const bodyText = [...document.body.childNodes]
        .filter((n) => n !== root && n !== chip)
        .map((n) => n.innerText || '').join('\\n');
      const code = /\\b([A-Z0-9]{4})[- ]?([A-Z0-9]{4})\\b/.exec(bodyText);
      if (code && stage === 'code') {
        clearInterval(phoneTimer);
        const box = $('cd-phone-code');
        box.textContent = code[1] + '-' + code[2];
        box.style.display = 'block';
        phoneError('');
        $('cd-phone-go').textContent = T.newCode;
        return;
      }
      if (stage === 'input') {
        const input = [...document.querySelectorAll('input')]
          .find((el) => !root.contains(el)
            && (el.type === 'tel' || /phone/i.test(
              (el.placeholder || '') + (el.getAttribute('aria-label') || ''))));
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(
            window.HTMLInputElement.prototype, 'value').set;
          setter.call(input, number);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.dispatchEvent(new Event('change', { bubbles: true }));
          const next = nativeButtons().find((el) =>
            /^\\s*(next|continue|ok)\\s*$/i.test(el.textContent || ''));
          if (next) {
            stage = 'code';
            setTimeout(() => { try { next.click(); } catch {} }, 350);
          }
        }
      }
      if (Date.now() - started > 12000) {
        clearInterval(phoneTimer);
        phoneError(T.phoneFail);
        revealNative();
      }
    }, 600);
  }

  $('cd-phone-btn').addEventListener('click', showPhone);
  $('cd-qr-back').addEventListener('click', () => {
    clearInterval(phoneTimer);
    // WhatsApp may already be mid phone-flow underneath; a
    // reload is the clean way back to a fresh QR code.
    if ($('cd-phone-code').style.display !== 'none') location.reload();
    else showQr();
  });
  const submitPhone = () => {
    const raw = $('cd-phone-input').value.replace(/[^\\d+]/g, '');
    const digits = raw.replace(/\\D/g, '');
    if (digits.length < 7 || digits.length > 15) {
      phoneError(T.phoneError);
      return;
    }
    phoneError('');
    $('cd-phone-code').style.display = 'none';
    $('cd-phone-go').textContent = T.getting;
    drivePhoneFlow(raw.startsWith('+') ? raw : '+' + digits);
  };
  $('cd-phone-go').addEventListener('click', submitPhone);
  $('cd-phone-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitPhone();
    e.stopPropagation();
  });
  chip.addEventListener('click', () => { showQr(); });

  // Adaptive polling: fast only while the QR is on screen,
  // slow once logged in, paused-ish while hidden.
  (function loop() {
    tick();
    const delay = document.hidden ? 5000
      : loggedIn() ? 4000
      : root.classList.contains('cd-open') ? 900 : 1500;
    setTimeout(loop, delay);
  })();
})();
`;
}

module.exports = { connectScript };
