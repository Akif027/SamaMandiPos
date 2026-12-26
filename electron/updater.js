const { app, ipcMain, dialog } = require("electron");
const { autoUpdater } = require("electron-updater");

let status = {
  state: "idle",
  version: app.getVersion(),
  availableVersion: "",
  message: "",
};
let getWindow = () => null;
let logLine = () => undefined;
let started = false;

function setStatus(next) {
  status = { ...status, ...next, version: app.getVersion() };
  const win = getWindow();
  if (win && !win.isDestroyed()) {
    win.webContents.send("updates:status", status);
  }
}

function setupAutoUpdate(options) {
  getWindow = options.getWindow;
  logLine = options.logLine;

  ipcMain.handle("updates:status", async () => status);
  ipcMain.handle("updates:check", async () => checkForUpdates(true));
  ipcMain.handle("updates:install", async () => installUpdate());

  if (!app.isPackaged || started) return;
  started = true;

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.disableWebInstaller = true;
  autoUpdater.logger = {
    info: (message) => logLine(`[update] ${message}`),
    warn: (message) => logLine(`[update] ${message}`),
    error: (message) => logLine(`[update] ${message}`),
    debug: () => undefined,
  };

  autoUpdater.on("checking-for-update", () => {
    setStatus({ state: "checking", message: "Checking for updates" });
  });
  autoUpdater.on("update-available", (info) => {
    setStatus({
      state: "downloading",
      availableVersion: info.version,
      message: `Downloading version ${info.version}`,
    });
  });
  autoUpdater.on("update-not-available", () => {
    setStatus({ state: "current", availableVersion: "", message: "This PC has the latest version" });
  });
  autoUpdater.on("download-progress", (progress) => {
    const percent = Math.round(progress.percent || 0);
    setStatus({ state: "downloading", message: `Downloading update ${percent}%` });
  });
  autoUpdater.on("update-downloaded", (info) => {
    setStatus({
      state: "ready",
      availableVersion: info.version,
      message: `Version ${info.version} is ready. Restart to install.`,
    });
    const win = getWindow();
    if (!win || win.isDestroyed()) return;
    dialog
      .showMessageBox(win, {
        type: "info",
        buttons: ["Restart now", "Later"],
        defaultId: 0,
        cancelId: 1,
        title: "Update ready",
        message: `Sama Mandi POS ${info.version} is ready.`,
        detail: "Restart to install it. Bills and settings on this PC stay saved.",
      })
      .then((result) => {
        if (result.response === 0) installUpdate();
      })
      .catch(() => undefined);
  });
  autoUpdater.on("error", (error) => {
    const message = error?.message || String(error);
    logLine(`[update] ${message}`);
    setStatus({ state: "error", message: "Could not check for updates" });
  });

  setTimeout(() => {
    void checkForUpdates(false);
  }, 8000);
  setInterval(() => {
    void checkForUpdates(false);
  }, 6 * 60 * 60 * 1000);
}

async function checkForUpdates(manual) {
  if (!app.isPackaged) {
    setStatus({ state: "current", message: "Updates run in the installed app" });
    return status;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    const message = error?.message || String(error);
    logLine(`[update] ${message}`);
    if (manual) setStatus({ state: "error", message: "Could not check for updates" });
  }
  return status;
}

function installUpdate() {
  if (status.state !== "ready") return { ok: false, error: "No update is ready" };
  autoUpdater.quitAndInstall(true, true);
  return { ok: true };
}

module.exports = { setupAutoUpdate };
