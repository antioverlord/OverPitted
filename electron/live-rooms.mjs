import { platformRoom } from '../src/lib/live-platforms.js';

export function installRoomViews(win, { WebContentsView, ipcMain, session, shell }) {
  const views = new Map();
  function close(side) {
    const entry = views.get(side);
    if (!entry) return;
    const { view } = entry;
    views.delete(side);
    if (!win.isDestroyed()) win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close({ waitForBeforeUnload: false });
  }
  function trusted(event, side) {
    return ['a', 'b', 'chat'].includes(side) && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
      && event.senderFrame.url.startsWith('ovp://app/');
  }
  ipcMain.handle('room:open', (event, side, id, input) => {
    if (!trusted(event, side) || typeof id !== 'string' || !id) return false;
    const chat = side === 'chat';
    const room = platformRoom(input);
    if (!room) return false;
    close(side);
    const isolated = session.fromPartition(`persist:overpitted-room-${room.id}`);
    isolated.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const view = new WebContentsView({ webPreferences: {
      session: isolated, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
    } });
    const entry = { id, view };
    views.set(side, entry);
    view.setVisible(false);
    win.contentView.addChildView(view);
    const contents = view.webContents;
    contents.setAudioMuted(!!chat);
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) void shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    const guard = event => {
      if (!event.url.startsWith('https://')) event.preventDefault();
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
    void contents.loadURL(chat ? room.chat : room.url).catch(error => {
      if (error.code !== 'ERR_ABORTED') failed();
    });
    return true;
  });
  ipcMain.on('room:bounds', (event, side, id, rect) => {
    const entry = views.get(side);
    if (!entry || entry.id !== id || !trusted(event, side)) return;
    const { view } = entry;
    if (!rect) return view.setVisible(false);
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
    ipcMain.removeAllListeners('room:bounds');
    ipcMain.removeAllListeners('room:close');
  });
}
