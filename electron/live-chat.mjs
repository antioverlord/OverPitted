// Only the provider's scan widget can be visible. Keep the login material inside its own origin.
export const scanStyle = `html,body{overflow:hidden!important;background:white!important}
  body *{visibility:hidden!important}
  body [data-ovp-scan],body [data-ovp-scan] *{visibility:visible!important}
  body [data-ovp-parent]{transform:none!important;overflow:visible!important;filter:none!important;contain:none!important}
  body [data-ovp-scan]{position:fixed!important;left:50%!important;top:50%!important;transform:translate(-50%,-50%)!important;margin:0!important;background:white!important}`;

// Runs in the room document. Submit once, through the site's own editor and send button.
export async function submitComment(platform, text, url) {
  const bili = platform === 'bilibili';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const sameRoom = () => location.origin + location.pathname.replace(/\/$/, '') === url;
  for (let attempt = 0; attempt < 40 && sameRoom(); attempt++) {
    const panel = document.querySelector(bili ? '#chat-control-panel-vm' : '.chatLayer .chatInput');
    const input = panel?.querySelector('textarea, [contenteditable="true"], input[type="text"]');
    if (panel && /请先登录|登录发弹幕|登录后/.test(panel.textContent.replace(/\s/g, ''))) return 'login';
    if (!input) { await wait(150); continue; }
    const read = () => input.isContentEditable ? input.textContent : input.value;
    if (input.disabled || input.readOnly || (input.maxLength >= 0 && text.length > input.maxLength)) return 'blocked';
    if (input.isContentEditable) input.textContent = text;
    else {
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, text);
    }
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
    await wait(120);
    const button = [...panel.querySelectorAll('button,div,span,[role="button"]')].reverse().find(el =>
      el.textContent?.trim() === '发送' && el.offsetHeight && !el.contains(input)) || panel.querySelector('.send-btn-wrapper');
    if (!sameRoom() || !input.isConnected || read() !== text || !button || button.disabled ||
        button.getAttribute('aria-disabled') === 'true' || !button.offsetHeight) return 'blocked';
    button.click();
    for (let i = 0; i < 15; i++) {
      await wait(100);
      if (!sameRoom() || !input.isConnected) return 'unavailable';
      if (!read()) return 'submitted';
    }
    return 'unavailable';
  }
  return 'unavailable';
}

export async function openLogin(platform, url) {
  const bili = platform === 'bilibili';
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const sameRoom = () => location.origin + location.pathname.replace(/\/$/, '') === url;
  for (let attempt = 0; attempt < 40 && sameRoom(); attempt++) {
    const panel = document.querySelector(bili ? '#chat-control-panel-vm' : '.chatLayer .chatInput');
    if (!panel) { await wait(150); continue; }
    const buttons = [...panel.querySelectorAll('button,a,[role="button"],span')]
      .filter(el => el.offsetHeight && /^登录$/.test(el.innerText?.trim() || el.getAttribute('aria-label') || ''));
    const button = buttons.at(-1);
    if (!button) return panel.querySelector('textarea,[contenteditable="true"],input[type="text"]') ? 'ready' : 'unavailable';
    button.click();
    for (let i = 0; i < 60 && sameRoom(); i++) {
      await wait(150);
      const scan = bili ? document.querySelector('.bili-mini-scan-code') :
        [...document.images].find(img => img.offsetWidth >= 120 && img.offsetWidth <= 220 && img.offsetHeight === img.offsetWidth &&
          img.parentElement?.parentElement?.textContent.includes('扫描二维码登录'))?.parentElement;
      if (!scan?.querySelector('img')?.naturalWidth) continue;
      for (let p = scan.parentElement; p && p !== document.body; p = p.parentElement) p.dataset.ovpParent = '';
      scan.dataset.ovpScan = '';
      return 'opened';
    }
    break;
  }
  return 'unavailable';
}

export function loginState(platform) {
  const panel = document.querySelector(platform === 'bilibili' ? '#chat-control-panel-vm' : '.chatLayer .chatInput');
  if (!panel) return 'loading';
  if (/请先登录|登录发弹幕|登录后/.test(panel.textContent.replace(/\s/g, ''))) return 'guest';
  return panel.querySelector('textarea,[contenteditable="true"],input[type="text"]') ? 'ready' : 'loading';
}
