const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("samaDesktop", {
  platform: process.platform,
  isDesktop: true,
  getPrinters: () => ipcRenderer.invoke("printers:list"),
  printHtml: (opts) => ipcRenderer.invoke("printers:printHtml", opts),
  printTcp: (opts) => ipcRenderer.invoke("printers:printTcp", opts),
});
