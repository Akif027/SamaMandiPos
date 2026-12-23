const { app, BrowserWindow, Menu, shell, dialog } = require("electron");
const path = require("path");
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs");
const os = require("os");

const isDev = !app.isPackaged;
const PORT = process.env.SAMA_POS_PORT || (isDev ? 3000 : 3847);
const APP_URL = `http://127.0.0.1:${PORT}`;

let mainWindow = null;
let nextProcess = null;
let serverLog = "";

function logLine(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  serverLog += `${line}\n`;
  console.log(line);
  try {
    const logFile = path.join(app.getPath("userData"), "sama-pos.log");
    fs.appendFileSync(logFile, `${line}\n`);
  } catch {
    // ignore log write failures
  }
}

function toPrismaFileUrl(filePath) {
  return `file:${filePath.replace(/\\/g, "/")}`;
}

function getUserDataDbPath() {
  const dir = path.join(app.getPath("userData"), "data");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "sama-mandi.db");
}

function ensureProductionDatabase() {
  const target = getUserDataDbPath();
  if (fs.existsSync(target)) return target;

  const candidates = [
    path.join(process.resourcesPath, "prisma", "dev.db"),
    path.join(app.getAppPath(), "prisma", "dev.db"),
  ];

  for (const source of candidates) {
    if (fs.existsSync(source)) {
      fs.copyFileSync(source, target);
      logLine(`Copied seed database from ${source}`);
      break;
    }
  }

  return target;
}

function getStandaloneNodePath(standaloneDir) {
  const nm = path.join(standaloneDir, "node_modules");
  const packedNm = path.join(standaloneDir, "_node_modules");

  if (fs.existsSync(nm)) return nm;
  if (fs.existsSync(packedNm)) return packedNm;

  throw new Error(
    "Missing server dependencies (_node_modules). Rebuild with npm run desktop:build."
  );
}

function waitForServer(url, attempts = 90) {
  return new Promise((resolve, reject) => {
    let tries = 0;

    const ping = () => {
      tries += 1;
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on("error", () => {
        if (tries >= attempts) {
          reject(
            new Error(
              `Server did not start at ${url}\n\nDetails:\n${serverLog.slice(-1200) || "No server output captured."}`
            )
          );
          return;
        }
        setTimeout(ping, 500);
      });
    };

    ping();
  });
}

function startNextServer() {
  if (isDev) return Promise.resolve();

  const dbPath = ensureProductionDatabase();
  const standaloneDir = path.join(process.resourcesPath, "standalone");
  const serverJs = path.join(standaloneDir, "server.js");

  if (!fs.existsSync(serverJs)) {
    return Promise.reject(
      new Error(
        "Production server missing. Run npm run desktop:build before installing."
      )
    );
  }

  let nodePath;
  try {
    nodePath = getStandaloneNodePath(standaloneDir);
  } catch (error) {
    return Promise.reject(error);
  }

  logLine(`Starting server from ${serverJs}`);
  logLine(`NODE_PATH=${nodePath}`);
  logLine(`DATABASE_URL=${toPrismaFileUrl(dbPath)}`);

  nextProcess = spawn(process.execPath, [serverJs], {
    cwd: standaloneDir,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      PORT: String(PORT),
      HOSTNAME: "127.0.0.1",
      DATABASE_URL: toPrismaFileUrl(dbPath),
      NODE_ENV: "production",
      NODE_PATH: nodePath,
    },
    stdio: "pipe",
  });

  nextProcess.stdout?.on("data", (d) => logLine(`[next] ${String(d).trim()}`));
  nextProcess.stderr?.on("data", (d) => logLine(`[next:err] ${String(d).trim()}`));
  nextProcess.on("exit", (code) => {
    logLine(`Next server exited with code ${code}`);
  });
  nextProcess.on("error", (err) => {
    logLine(`Next process error: ${err.message}`);
  });

  return waitForServer(APP_URL);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: "#0f766e",
    title: "Sama Mandi POS",
    icon: path.join(__dirname, "icon.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.loadURL(APP_URL);

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

async function listSystemPrinters() {
  const win = mainWindow || BrowserWindow.getAllWindows()[0];
  if (!win) return [];
  try {
    const printers = await win.webContents.getPrintersAsync();
    return printers.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: !!p.isDefault,
    }));
  } catch (error) {
    logLine(`listSystemPrinters failed: ${error?.message || error}`);
    return [];
  }
}

async function resolvePrinterName(requested) {
  const printers = await listSystemPrinters();
  if (!printers.length) return { name: undefined, matched: false, printers };

  const want = String(requested || "").trim();
  if (!want) {
    const def = printers.find((p) => p.isDefault) || printers[0];
    return { name: def?.name, matched: true, printers };
  }

  const lower = want.toLowerCase();
  const exact = printers.find(
    (p) =>
      p.name === want ||
      p.displayName === want ||
      p.name.toLowerCase() === lower ||
      (p.displayName || "").toLowerCase() === lower
  );
  if (exact) return { name: exact.name, matched: true, printers };

  const fuzzy = printers.find(
    (p) =>
      p.name.toLowerCase().includes(lower) ||
      (p.displayName || "").toLowerCase().includes(lower)
  );
  if (fuzzy) return { name: fuzzy.name, matched: true, printers };

  // Fall back to default rather than a bad name (silent print fails otherwise)
  const def = printers.find((p) => p.isDefault) || printers[0];
  logLine(
    `Printer "${want}" not found. Falling back to "${def?.name || "default"}"`
  );
  return { name: def?.name, matched: false, printers };
}

function setupPrinterIpc() {
  const { ipcMain } = require("electron");

  ipcMain.handle("printers:list", async () => listSystemPrinters());

  let printChain = Promise.resolve();

  ipcMain.handle("printers:printHtml", async (_event, opts = {}) => {
    const html = String(opts.html || "");
    const requestedDevice = opts.deviceName ? String(opts.deviceName) : "";
    const silent = opts.silent !== false;
    if (!html) return { ok: false, error: "Nothing to print" };

    const run = async () => {
      const resolved = await resolvePrinterName(requestedDevice);
      const deviceName = resolved.name;
      logLine(
        `Print start silent=${silent} requested="${requestedDevice}" resolved="${deviceName || ""}"`
      );

      const tmpFile = path.join(
        os.tmpdir(),
        `sama-pos-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`
      );
      fs.writeFileSync(tmpFile, html, "utf8");

      return new Promise((resolve) => {
        const printWin = new BrowserWindow({
          show: false,
          width: 420,
          height: 640,
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
          },
        });

        let settled = false;
        const finish = (result) => {
          if (settled) return;
          settled = true;
          try {
            if (!printWin.isDestroyed()) printWin.close();
          } catch {
            // ignore
          }
          try {
            fs.unlinkSync(tmpFile);
          } catch {
            // ignore
          }
          logLine(
            `Print finish ok=${result.ok}${result.error ? ` error=${result.error}` : ""}`
          );
          resolve(result);
        };

        const attemptPrint = (useSilent, useDevice, allowRetry) => {
          if (printWin.isDestroyed()) {
            finish({ ok: false, error: "Print window closed" });
            return;
          }
          printWin.webContents.print(
            {
              silent: useSilent,
              printBackground: true,
              deviceName: useDevice || undefined,
            },
            (success, failureReason) => {
              if (success) {
                finish({ ok: true, deviceName: useDevice || null });
                return;
              }
              logLine(
                `Print attempt failed silent=${useSilent} device="${useDevice || ""}" reason=${failureReason || "unknown"}`
              );
              if (allowRetry) {
                // Retry silent on default printer, then non-silent as last resort
                if (useSilent && useDevice) {
                  attemptPrint(true, undefined, true);
                  return;
                }
                if (useSilent) {
                  attemptPrint(false, undefined, false);
                  return;
                }
              }
              finish({
                ok: false,
                error:
                  failureReason ||
                  (resolved.matched
                    ? "Print failed"
                    : `Printer not found: ${requestedDevice || "(default)"}`),
              });
            }
          );
        };

        printWin.webContents.on("did-finish-load", () => {
          setTimeout(() => attemptPrint(silent, deviceName, true), 500);
        });

        printWin.webContents.on("did-fail-load", (_e, code, desc) => {
          finish({
            ok: false,
            error: `Could not load print content (${desc || code})`,
          });
        });

        setTimeout(() => {
          finish({ ok: false, error: "Print timed out" });
        }, 60000);

        printWin.loadFile(tmpFile).catch((err) => {
          finish({ ok: false, error: err?.message || "loadFile failed" });
        });
      });
    };

    const job = printChain.then(run, run);
    printChain = job.then(
      () => undefined,
      () => undefined
    );
    return job;
  });
}

function buildMenu() {
  const template = [
    {
      label: "Sama Mandi",
      submenu: [
        { role: "reload" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "quit", label: "Exit" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "zoomin" },
        { role: "zoomout" },
        { role: "resetzoom" },
        { type: "separator" },
        { role: "toggledevtools" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function boot() {
  try {
    if (!isDev) {
      await startNextServer();
    } else {
      await waitForServer(APP_URL, 80);
    }
    buildMenu();
    createWindow();
  } catch (error) {
    dialog.showErrorBox(
      "Sama Mandi POS failed to start",
      error?.message || String(error)
    );
    app.quit();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    setupPrinterIpc();
    return boot();
  });

  app.on("window-all-closed", () => {
    if (nextProcess && !nextProcess.killed) nextProcess.kill();
    if (process.platform !== "darwin") app.quit();
  });

  app.on("before-quit", () => {
    if (nextProcess && !nextProcess.killed) nextProcess.kill();
  });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
