const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("samaDesktop", {
  platform: process.platform,
  isDesktop: true,
  getPrinters: () => ipcRenderer.invoke("printers:list"),
  printHtml: (opts) => ipcRenderer.invoke("printers:printHtml", opts),
  printTcp: (opts) => ipcRenderer.invoke("printers:printTcp", opts),
  getUpdateStatus: () => ipcRenderer.invoke("updates:status"),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  onUpdateStatus: (handler) => {
    const listener = (_event, status) => handler(status);
    ipcRenderer.on("updates:status", listener);
    return () => ipcRenderer.removeListener("updates:status", listener);
  },
});
