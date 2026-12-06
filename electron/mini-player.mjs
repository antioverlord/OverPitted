/** Reuse the live player window so audio, buffering and synchronized chat stay intact. */
export function installMiniPlayer(win, { ipcMain, screen }) {
  let previous = null;
  function setMini(enabled) {
    if (enabled && !previous) {
      previous = { bounds: win.getNormalBounds(), maximized: win.isMaximized(), minimum: win.getMinimumSize(), onTop: win.isAlwaysOnTop() };
      if (win.isMaximized()) win.unmaximize();
      const area = screen.getDisplayMatching(win.getBounds()).workArea;
      const width = Math.min(720, area.width), height = Math.min(440, area.height);
      win.setMinimumSize(380, 240);
      win.setBounds({ x: area.x + area.width - width - 20, y: area.y + area.height - height - 20, width, height });
      win.setAlwaysOnTop(true, 'floating');
    } else if (!enabled && previous) {
      const saved = previous; previous = null;
      win.setAlwaysOnTop(saved.onTop);
      win.setMinimumSize(...saved.minimum);
      win.setBounds(saved.bounds);
      if (saved.maximized) win.maximize();
    }
    return !!previous;
  }
  ipcMain.handle('live:mini-player', (event, enabled) => {
    if (event.sender !== win.webContents || typeof enabled !== 'boolean') return !!previous;
    return setMini(enabled);
  });
  // A renderer reload must not leave the restored normal UI in a tiny pinned window.
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) setMini(false); });
  win.once('closed', () => ipcMain.removeHandler('live:mini-player'));
}
