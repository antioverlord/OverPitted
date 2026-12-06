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
