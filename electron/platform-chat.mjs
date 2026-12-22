import { platformRoom } from '../src/lib/live-platforms.js';

// These are the provider's actual controls: login, restrictions and emotes stay
// in the provider origin. Never expose the application preload to these pages.
export function chatLayout(platform) {
  const common = `html,body{min-width:0!important;width:100%!important;height:100%!important;overflow:hidden!important;background:white!important}
    body *{visibility:hidden!important}
    [data-ovp-chat],[data-ovp-chat] *{visibility:visible!important}
    [data-ovp-chat-parent]:not(html):not(body){transform:none!important;overflow:visible!important;contain:none!important}
    [data-ovp-chat]{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;min-width:0!important;max-width:none!important;margin:0!important;padding:0!important;transform:none!important;box-sizing:border-box!important;z-index:999!important}`;
  if (platform === 'huya') return common + `#chatRoom{position:absolute!important;inset:0 0 112px!important;width:100%!important;height:auto!important}.chat-room__bd,.chat-room__scroll{height:100%!important}#tipsOrchat{position:absolute!important;inset:auto 0 0!important;height:112px!important;width:100%!important}.chat-room__ft{width:100%!important}.room-chat-tools{min-width:0!important}.chat-host-pic{display:none!important}.chat-room__ft__chat{padding-left:5px!important}`;
  if (platform === 'douyu') return common + `.layout-Player-asideMainTop{position:absolute!important;inset:0 0 112px!important;height:auto!important;overflow:hidden!important}.layout-Player-barrageStage{position:absolute!important;inset:0!important;height:100%!important}.ChatRank,.ChatTabContainer,.FansMedalPanel-container{display:none!important}.layout-Player-chat{position:static!important}.Chat{position:absolute!important;top:auto!important;left:0!important;right:0!important;bottom:0!important;width:100%!important;height:100px!important}.ChatSend{width:100%!important}.ChatSend-box{width:auto!important}.ChatToolBar{width:100%!important}`;
  return '';
}

export function markChat(platform) {
  const selector = platform === 'huya' ? '.room-sidebar-chat' : platform === 'douyu' ? '#js-player-asideMain' : '';
  const dedicated = {twitch:'.chat-room, [data-test-selector="chat-room-component-layout"]',youtube:'yt-live-chat-renderer',kick:'#channel-chatroom, #chatroom, [data-chatroom]'}[platform];
  const root = selector ? document.querySelector(selector) : dedicated ? document.querySelector(dedicated) : null;
  if (!root) return false;
  root.dataset.ovpChat = '';
  for (let p = root.parentElement; p; p = p.parentElement) p.dataset.ovpChatParent = '';
  document.querySelectorAll('video,audio').forEach(media => media.pause());
  if (!window.__ovpChatLogin) {
    window.__ovpChatLogin = true;
    document.addEventListener('click',event=>{
      const target = event.target.closest?.('a,button,span,em,[role="button"]');
      if (event.isTrusted && target && /^(登录|登 录|log in|sign in)$/i.test(target.textContent.trim())) {
        event.preventDefault(); event.stopImmediatePropagation(); console.info('__OVP_PLATFORM_LOGIN__');
      }
    },true);
  }
  return true;
}

export function installPlatformChat(win, { BrowserWindow, WebContentsView, ipcMain, session }) {
  let entry;
  const trusted = event => !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url.startsWith('ovp://app/');
  const allowed = (raw, room) => {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
      const auth = { huya: ['huya.com'], douyu: ['douyu.com'], twitch: ['twitch.tv'], kick: ['kick.com'], youtube: ['youtube.com', 'accounts.google.com'] }[room.id] || [];
      return auth.some(host => u.hostname === host || u.hostname.endsWith('.' + host));
    } catch { return false; }
  };
  function close() {
    const old = entry; entry = undefined;
    if (!old) return;
    clearTimeout(old.timeout); clearInterval(old.prepare);
    old.login?.destroy();
    if (!win.isDestroyed()) win.contentView.removeChildView(old.view);
    if (!old.view.webContents.isDestroyed()) old.view.webContents.close({ waitForBeforeUnload: false });
  }
  function report(target, state) {
    if (entry === target && !win.isDestroyed()) win.webContents.send('platform-chat:state', target.id, state);
  }
  function login(target, url = target.room.url) {
    if (entry !== target || !allowed(url, target.room)) return false;
    if (target.login && !target.login.isDestroyed()) { target.login.focus(); return true; }
    const auth = new BrowserWindow({ parent: win, modal: true, width: 1000, height: 760, title: `${target.room.name} · 登录`, autoHideMenuBar: true,
      webPreferences: { session: target.isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    target.login = auth;
    auth.webContents.setAudioMuted(true);
    auth.webContents.setWindowOpenHandler(({ url }) => { if (allowed(url, target.room)) void auth.loadURL(url).catch(() => {}); return { action: 'deny' }; });
    const guard = (event, url) => { if (!allowed(url, target.room)) event.preventDefault(); };
    auth.webContents.on('will-navigate', guard); auth.webContents.on('will-redirect', guard);
    auth.on('closed', () => { target.login = undefined; if (entry === target) target.view.webContents.reload(); });
    void auth.loadURL(url).catch(() => report(target, 'error'));
    return true;
  }
  ipcMain.handle('platform-chat:open', (event, id, raw) => {
    if (!trusted(event) || typeof id !== 'string' || !id) return false;
    const room = platformRoom(raw);
    if (!room?.embeddedChat) return false;
    close();
    const isolated = session.fromPartition(`persist:overpitted-room-${room.id}`);
    isolated.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const view = new WebContentsView({ webPreferences: { session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false } });
    const target = entry = { id, room, isolated, view };
    win.contentView.addChildView(view); view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 340, height: 600 });
    const wc = view.webContents; wc.setAudioMuted(true);
    wc.on('console-message', (_event, ...args) => {
      if (args.includes('__OVP_PLATFORM_LOGIN__') || _event.message === '__OVP_PLATFORM_LOGIN__') login(target);
    });
    wc.setWindowOpenHandler(({ url }) => { login(target, url); return { action: 'deny' }; });
    const guard = (event, url) => { if (!allowed(url, room)) event.preventDefault(); };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    const prepare = async () => {
      if (entry !== target || wc.isDestroyed() || !allowed(wc.getURL(), room)) return;
      try {
        if (await wc.executeJavaScript(`(${markChat.toString()})(${JSON.stringify(room.id)})`)) {
          clearInterval(target.prepare); clearTimeout(target.timeout);
          report(target, 'ready'); target.ready = true;
          if (target.bounds) applyBounds(target, target.bounds);
        }
      } catch { /* The room can still be hydrating or navigating. */ }
    };
    wc.on('dom-ready', () => {
      target.ready = false; view.setVisible(false);
      const css = chatLayout(room.id);
      void (css ? wc.insertCSS(css, { cssOrigin: 'user' }) : Promise.resolve()).then(prepare).catch(() => {});
      clearInterval(target.prepare); target.prepare = setInterval(prepare, 500);
    });
    wc.on('render-process-gone', () => {target.ready=false;view.setVisible(false);report(target, 'error');});
    target.timeout = setTimeout(() => { if (!target.ready) { clearInterval(target.prepare); report(target, 'error'); } }, 30000);
    void wc.loadURL(room.chat).catch(() => report(target, 'error'));
    return true;
  });
  function applyBounds(target, rect) {
    target.bounds = rect;
    if (!rect || !target.ready) { target.view.setVisible(false); return; }
    const zoom = win.webContents.getZoomFactor(), [w, h] = win.getContentSize();
    const [x, y, width, height] = [rect.x, rect.y, rect.width, rect.height].map(n => Math.round(n * zoom));
    if (![x,y,width,height].every(Number.isFinite) || x < 0 || y < 0 || x >= w || y >= h || width <= 0 || height <= 0) { target.view.setVisible(false); return; }
    target.view.setBounds({ x,y,width:Math.min(width,w-x),height:Math.min(height,h-y) }); target.view.setVisible(true);
  }
  ipcMain.on('platform-chat:bounds', (event, id, rect) => { if (trusted(event) && entry?.id === id) applyBounds(entry, rect); });
  ipcMain.on('platform-chat:close', (event, id) => { if (trusted(event) && entry?.id === id) close(); });
  ipcMain.handle('platform-chat:login', (event, id) => trusted(event) && entry?.id === id ? login(entry) : false);
  win.webContents.on('did-start-navigation', (_event,_url,inPlace,main) => { if (main && !inPlace) close(); });
  win.once('closed', () => {
    close();
    for (const name of ['open','login']) ipcMain.removeHandler(`platform-chat:${name}`);
    for (const name of ['bounds','close']) ipcMain.removeAllListeners(`platform-chat:${name}`);
  });
}
