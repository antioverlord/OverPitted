// A separate top-level WebContents keeps the provider's frame restrictions intact.
// No application preload or Node access is exposed to the remote dashboard.
export const LIVE_TIMING_URL = 'https://app.formula1dashboard.com/live-timing/';
export const LIVE_TIMING_PARTITION = 'persist:overpitted-live-timing';
const PROVIDER_ORIGIN = new URL(LIVE_TIMING_URL).origin;

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch { return null; }
}

/** Install the fixed-source viewer for one application window. */
export function installLiveTiming(win, { WebContentsView, ipcMain, session, shell }, log = () => {}) {
  const applicationContents = win.webContents;
  let view = null;
  let bounds = null;
  let state = { status: 'loading' };
  let disposed = false;

  const trusted = event => !disposed && !win.isDestroyed()
    && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
    && /^ovp:\/\/app\//.test(event.senderFrame?.url ?? '');
  const current = candidate => view === candidate && !candidate.webContents.isDestroyed();

  function applyBounds() {
    if (!view || view.webContents.isDestroyed() || win.isDestroyed()) return;
    if (!bounds) { view.setVisible(false); return; }
    const [width, height] = win.getContentSize();
    const zoom = win.webContents.getZoomFactor();
    const x = Math.max(0, Math.min(width, Math.round(bounds.x * zoom)));
    const y = Math.max(0, Math.min(height, Math.round(bounds.y * zoom)));
    const w = Math.max(0, Math.min(width - x, Math.round(bounds.width * zoom)));
    const h = Math.max(0, Math.min(height - y, Math.round(bounds.height * zoom)));
    view.setBounds({ x, y, width: w, height: h });
    const visible = bounds.visible && state.status === 'ready' && w > 0 && h > 0;
    view.setVisible(visible);
    view.webContents.setAudioMuted(!visible);
  }

  function report(candidate, next) {
    if (!current(candidate) || disposed || win.isDestroyed() || win.webContents.isDestroyed()) return;
    state = next;
    applyBounds();
    win.webContents.send('live-timing:state', state);
  }

  function close() {
    const previous = view;
    view = null;
    bounds = null;
    if (!previous) return;
    if (!win.isDestroyed()) win.contentView.removeChildView(previous);
    if (!previous.webContents.isDestroyed()) previous.webContents.close({ waitForBeforeUnload: false });
  }

  const external = value => {
    const url = httpUrl(value);
    if (url) void shell.openExternal(url.href).catch(error => log(`[live-timing] ${error.message}`));
  };

  function load(candidate) {
    report(candidate, { status: 'loading' });
    void candidate.webContents.loadURL(LIVE_TIMING_URL).catch(error => {
      // Superseded loads and a destroyed viewer are normal when switching pages.
      if (!current(candidate) || error.code === 'ERR_ABORTED' || error.errno === -3) return;
      log(`[live-timing] ${error.message}`);
      report(candidate, { status: 'error', message: '实时数据页面暂时无法加载，请刷新或在浏览器中打开。' });
    });
  }

  function open(event) {
    if (!trusted(event)) throw new Error('Live timing is only available to the application window.');
    if (view && !view.webContents.isDestroyed()) {
      win.webContents.send('live-timing:state', state);
      return;
    }
    const isolated = session.fromPartition(LIVE_TIMING_PARTITION);
    isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    isolated.setPermissionCheckHandler(() => false);
    const candidate = new WebContentsView({ webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: false,
    } });
    view = candidate;
    bounds = null;
    candidate.setVisible(false);
    candidate.setBackgroundColor('#101217');
    win.contentView.addChildView(candidate);
    const contents = candidate.webContents;
    contents.setAudioMuted(true);
    contents.on('before-input-event', (event, input) => {
      if (!current(candidate) || !bounds?.expanded || input.type !== 'keyDown' || input.key !== 'Escape') return;
      event.preventDefault();
      if (!applicationContents.isDestroyed()) applicationContents.send('live-timing:exit-expanded');
    });
    contents.setWindowOpenHandler(({ url }) => {
      external(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', event => {
      if (httpUrl(event.url)?.origin === PROVIDER_ORIGIN) return;
      event.preventDefault();
      external(event.url);
    });
    contents.on('will-redirect', event => {
      if (!event.isMainFrame || httpUrl(event.url)?.origin === PROVIDER_ORIGIN) return;
      event.preventDefault();
      report(candidate, { status: 'error', message: '页面跳转到其他网站，请在浏览器中打开原站。' });
    });
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
      if (isMainFrame && !inPlace) report(candidate, { status: 'loading' });
    });
    contents.on('did-finish-load', () => {
      if (state.status !== 'error') report(candidate, { status: 'ready' });
    });
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      log(`[live-timing] ${code}: ${description}`);
      report(candidate, { status: 'error', message: '实时数据页面暂时无法加载，请刷新或在浏览器中打开。' });
    });
    contents.on('render-process-gone', (_event, details) => {
      log(`[live-timing] renderer exited: ${details.reason}`);
      report(candidate, { status: 'error', message: '实时数据页面已中断，请刷新重试。' });
    });
    contents.on('destroyed', () => {
      if (view !== candidate) return;
      view = null;
      bounds = null;
      if (disposed || win.isDestroyed()) return;
      win.contentView.removeChildView(candidate);
      state = { status: 'error', message: '实时数据页面已关闭，请刷新重试。' };
      if (!applicationContents.isDestroyed()) applicationContents.send('live-timing:state', state);
    });
    load(candidate);
  }

  const onClose = event => { if (trusted(event)) close(); };
  const onBounds = (event, next) => {
    if (!trusted(event) || !next || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(next[key]))) return;
    bounds = { x: next.x, y: next.y, width: Math.max(0, next.width), height: Math.max(0, next.height), visible: next.visible === true, expanded: next.expanded === true };
    applyBounds();
  };
  const onReload = event => {
    if (!trusted(event)) return;
    if (view && !view.webContents.isDestroyed()) load(view);
    else open(event);
  };
  const onNavigation = (_event, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) close(); };
  ipcMain.handle('live-timing:open', open);
  ipcMain.on('live-timing:close', onClose);
  ipcMain.on('live-timing:bounds', onBounds);
  ipcMain.on('live-timing:reload', onReload);
  win.on('resize', applyBounds);
  win.webContents.on('did-start-navigation', onNavigation);
  win.webContents.on('render-process-gone', close);

  function dispose() {
    if (disposed) return;
    disposed = true;
    close();
    ipcMain.removeHandler('live-timing:open');
    ipcMain.removeListener('live-timing:close', onClose);
    ipcMain.removeListener('live-timing:bounds', onBounds);
    ipcMain.removeListener('live-timing:reload', onReload);
    win.removeListener('resize', applyBounds);
    if (!applicationContents.isDestroyed()) {
      applicationContents.removeListener('did-start-navigation', onNavigation);
      applicationContents.removeListener('render-process-gone', close);
    }
  }
  win.once('closed', dispose);
  return dispose;
}
