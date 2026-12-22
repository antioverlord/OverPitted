import { platformRoom } from '../src/lib/live-platforms.js';
import { scanStyle, loginState, openLogin, submitComment } from './live-chat.mjs';
import { createBilibiliQr, getBilibiliEmotes, pollBilibiliQr, sendBilibiliComment } from './bilibili-login.mjs';

export function installRoomViews(win, { WebContentsView, ipcMain, session }) {
  const views = new Map();
  function close(side) {
    const entry = views.get(side);
    if (!entry) return;
    const { view } = entry;
    views.delete(side);
    entry.abort.abort();
    entry.loginKey = '';
    if (view && !win.isDestroyed()) win.contentView.removeChildView(view);
    if (view && !view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }
  function trusted(event, side) {
    return side === 'chat' && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
      && event.senderFrame.url.startsWith('ovp://app/');
  }
  ipcMain.handle('room:open', (event, side, id, input) => {
    if (!trusted(event, side) || typeof id !== 'string' || !id) return false;
    const room = platformRoom(input);
    if (!room || room.native) return false;
    close(side);
    const isolated = session.fromPartition(`persist:overpitted-room-${room.id}`);
    isolated.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const entry = { id, room, isolated, abort: new AbortController(), sending: false, loaded: Promise.resolve(true) };
    views.set(side, entry);
    if (room.id === 'bilibili') return true;
    const view = new WebContentsView({ webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
      backgroundThrottling: false,
    } });
    entry.view = view;
    view.setVisible(false);
    win.contentView.addChildView(view);
    const contents = view.webContents;
    contents.setAudioMuted(true);
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.setBounds({ x: 0, y: 0, width: 1280, height: 760 });
    contents.on('did-start-navigation', (_event, _url, inPlace, main) => {
      if (main && !inPlace) { entry.scanning = false; view.setVisible(false); }
    });
    contents.on('dom-ready', () => {
      if (platformRoom(contents.getURL())?.url !== room.url) return;
      void contents.executeJavaScript(`document.addEventListener('play', e => {
        if (e.target instanceof HTMLMediaElement) e.target.pause();
      }, true); document.querySelectorAll('video,audio').forEach(m => m.pause())`).catch(() => {});
    });
    const guard = event => {
      if (!event.url.startsWith('https://') || platformRoom(event.url)?.url !== room.url) event.preventDefault();
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    const failed = () => {
      if (views.get(side) !== entry) return;
      close(side);
      if (!win.isDestroyed()) win.webContents.send('room:error', id);
    };
    contents.once('render-process-gone', failed);
    contents.on('did-fail-load', (_event, code, _message, _url, main) => {
      if (main && code !== -3) failed();
    });
    entry.loaded = contents.loadURL(room.url).then(() => true).catch(error => {
      if (error.code !== 'ERR_ABORTED') failed();
      return false;
    });
    return true;
  });
  ipcMain.handle('room:emotes', async (event, id, url) => {
    const entry = views.get('chat');
    if (!trusted(event, 'chat') || !entry || entry.id !== id || entry.room.url !== url || entry.room.id !== 'bilibili') return { status: 'unavailable', packages: [] };
    try {
      const cookies = await entry.isolated.cookies.get({ url: 'https://api.live.bilibili.com/' });
      const result = await getBilibiliEmotes(url, cookies, fetch, entry.abort.signal);
      if (views.get('chat') !== entry) return { status: 'unavailable', packages: [] };
      entry.emotes = result.packages;
      return result;
    } catch { return { status: 'unavailable', packages: [] }; }
  });
  ipcMain.handle('room:send', async (event, id, url, text, emoteUnique) => {
    const entry = views.get('chat');
    if (!trusted(event, 'chat') || !entry || entry.id !== id || entry.room.url !== url || entry.room.native || entry.sending ||
        typeof text !== 'string' || !text.trim() || text.length > 200) return 'unavailable';
    entry.sending = true;
    let timer;
    try {
      const ready = await Promise.race([entry.loaded, new Promise(resolve => { timer = setTimeout(() => resolve(false), 12000); })]);
      if (!ready || views.get('chat') !== entry) return 'unavailable';
      if (entry.room.id === 'bilibili') {
        const cookies = await entry.isolated.cookies.get({ url: 'https://api.live.bilibili.com/' });
        if (emoteUnique !== undefined) {
          if (typeof emoteUnique !== 'string') return 'blocked';
          const catalog = await getBilibiliEmotes(url, cookies, fetch, entry.abort.signal);
          if (catalog.status === 'login') return 'login';
          if (catalog.status !== 'ready') return 'unavailable';
          if (!catalog.packages.some(group => !group.inline && group.emotes.some(emote => emote.unique === emoteUnique && emote.unlocked))) return 'blocked';
        }
        if (views.get('chat') !== entry) return 'unavailable';
        return await sendBilibiliComment(url, emoteUnique ?? text, cookies, fetch, entry.abort.signal, emoteUnique !== undefined);
      }
      if (emoteUnique !== undefined) return 'blocked';
      const wc = entry.view.webContents;
      if (!ready || views.get('chat') !== entry || wc.isDestroyed() || platformRoom(wc.getURL())?.url !== url) return 'unavailable';
      return await wc.executeJavaScript(`(${submitComment.toString()})(${JSON.stringify(entry.room.id)},${JSON.stringify(text.trim())},${JSON.stringify(url)})`);
    } catch { return 'unavailable'; }
    finally { clearTimeout(timer); entry.sending = false; }
  });
  ipcMain.handle('room:login', async (event, id, url) => {
    const entry = views.get('chat');
    if (!trusted(event, 'chat') || !entry || entry.id !== id || entry.room.url !== url || entry.room.native || entry.sending) return 'unavailable';
    if (entry.loginPending) return 'unavailable';
    entry.loginPending = true;
    let timer;
    try {
      if (entry.room.id === 'bilibili') {
        const cookies = await entry.isolated.cookies.get({ url: 'https://api.live.bilibili.com/' });
        if (cookies.some(cookie => cookie.name === 'SESSDATA' && cookie.value) &&
            cookies.some(cookie => cookie.name === 'DedeUserID' && cookie.value) &&
            cookies.some(cookie => cookie.name === 'bili_jct' && cookie.value)) return 'ready';
        const qr = await createBilibiliQr(entry.isolated.fetch.bind(entry.isolated));
        if (views.get('chat') !== entry) return 'unavailable';
        entry.loginKey = qr.key;
        entry.lastLoginPoll = 0;
        return qr.image;
      }
      const wc = entry.view.webContents;
      const ready = await Promise.race([entry.loaded, new Promise(resolve => { timer = setTimeout(() => resolve(false), 15000); })]);
      if (!ready || views.get('chat') !== entry || wc.isDestroyed() || platformRoom(wc.getURL())?.url !== url) return 'unavailable';
      const result = await wc.executeJavaScript(`(${openLogin.toString()})(${JSON.stringify(entry.room.id)},${JSON.stringify(url)})`);
      if (result === 'opened') {
        await wc.insertCSS(scanStyle, { cssOrigin: 'user' });
        entry.scanning = true;
      }
      return result;
    } catch { return 'unavailable'; }
    finally { clearTimeout(timer); entry.loginPending = false; }
  });
  ipcMain.handle('room:state', async (event, id) => {
    const entry = views.get('chat');
    if (!trusted(event, 'chat') || !entry || entry.id !== id) return 'unavailable';
    if (entry.room.id === 'bilibili' && entry.loginKey) {
      if (entry.loginPoll) return 'loading';
      if (Date.now() - entry.lastLoginPoll < 1200) return 'loading';
      const loginKey = entry.loginKey;
      entry.lastLoginPoll = Date.now();
      entry.loginPoll = true;
      try {
        const result = await pollBilibiliQr(loginKey, entry.isolated.fetch.bind(entry.isolated));
        if (views.get('chat') !== entry || entry.loginKey !== loginKey) return 'unavailable';
        if (result.status === 'expired') { entry.loginKey = ''; return 'expired'; }
        if (result.status === 'error') return 'loading';
        if (result.status !== 'ready') return 'guest';
        entry.loginKey = '';
        const cookies = await entry.isolated.cookies.get({ url: 'https://api.live.bilibili.com/' });
        return cookies.some(cookie => cookie.name === 'SESSDATA' && cookie.value) &&
          cookies.some(cookie => cookie.name === 'DedeUserID' && cookie.value) &&
          cookies.some(cookie => cookie.name === 'bili_jct' && cookie.value) ? 'ready' : 'unavailable';
      } catch { return 'loading'; }
      finally { entry.loginPoll = false; }
    }
    if (!entry.view) return 'guest';
    const wc = entry.view.webContents;
    if (wc.isDestroyed() || platformRoom(wc.getURL())?.url !== entry.room.url) return 'loading';
    try { return await wc.executeJavaScript(`(${loginState.toString()})(${JSON.stringify(entry.room.id)})`); }
    catch { return 'loading'; }
  });
  ipcMain.on('room:bounds', (event, side, id, rect) => {
    const entry = views.get(side);
    if (!entry || entry.id !== id || !trusted(event, side)) return;
    const { view } = entry;
    if (!view) return;
    if (!rect || !entry.scanning) return view.setVisible(false);
    const zoom = win.webContents.getZoomFactor();
    const [w, h] = win.getContentSize();
    const [x, y, width, height] = [rect.x, rect.y, rect.width, rect.height].map(v => Math.max(0, Math.round(v * zoom)));
    if (![x, y, width, height].every(Number.isFinite) || x >= w || y >= h || !width || !height) return view.setVisible(false);
    view.setBounds({ x, y, width: Math.min(width, w - x), height: Math.min(height, h - y) });
    view.setVisible(true);
  });
  ipcMain.on('room:close', (event, side, id) => {
    if (trusted(event, side) && views.get(side)?.id === id) close(side);
  });
  const reset = () => { for (const side of views.keys()) close(side); };
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) reset(); });
  win.once('closed', () => {
    reset();
    ipcMain.removeHandler('room:open');
    ipcMain.removeHandler('room:send');
    ipcMain.removeHandler('room:emotes');
    ipcMain.removeHandler('room:login');
    ipcMain.removeHandler('room:state');
    ipcMain.removeAllListeners('room:bounds');
    ipcMain.removeAllListeners('room:close');
  });
}
