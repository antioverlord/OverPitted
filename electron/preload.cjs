const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ovp", {
  isDesktop: true,
  whenVisible: () => ipcRenderer.invoke("win:when-visible"),
  minimize: () => ipcRenderer.send("win:minimize"),
  toggleMaximize: () => ipcRenderer.send("win:toggle-max"),
  isMaximized: () => ipcRenderer.invoke("win:is-maximized"),
  onMaximizedChange: (listener) => {
    const handle = (_event, maximized) => listener(maximized);
    ipcRenderer.on("win:maximized", handle);
    return () => ipcRenderer.removeListener("win:maximized", handle);
  },
  close: () => ipcRenderer.send("win:close"),
  miniPlayer: { set: enabled => ipcRenderer.invoke('live:mini-player', enabled) },
  rooms: {
    open: (slot, id, url) => ipcRenderer.invoke('room:open', slot, id, url),
    bounds: (slot, id, rect) => ipcRenderer.send('room:bounds', slot, id, rect),
    close: (slot, id) => ipcRenderer.send('room:close', slot, id),
    onError: listener => {
      const handle = (_event, id) => listener(id);
      ipcRenderer.on('room:error', handle);
      return () => ipcRenderer.removeListener('room:error', handle);
    },
  },
  liveTiming: {
    open: () => ipcRenderer.invoke('live-timing:open'),
    close: () => ipcRenderer.send('live-timing:close'),
    setBounds: bounds => ipcRenderer.send('live-timing:bounds', bounds),
    reload: () => ipcRenderer.send('live-timing:reload'),
    onExitExpanded: listener => {
      const handle = () => listener();
      ipcRenderer.on('live-timing:exit-expanded', handle);
      return () => ipcRenderer.removeListener('live-timing:exit-expanded', handle);
    },
    onState: listener => {
      const handle = (_event, state) => listener(state);
      ipcRenderer.on('live-timing:state', handle);
      return () => ipcRenderer.removeListener('live-timing:state', handle);
    },
  },
});
