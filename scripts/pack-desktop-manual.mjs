import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const appPackage = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const { UPDATE_OWNER, UPDATE_REPO } = require(path.join(root, "electron", "updateFeed.js"));
// Pass another folder to pack while the app in DesktopApp is open
const outDir = path.resolve(root, process.argv[2] || "DesktopApp");
const electronPkg = path.dirname(require.resolve("electron/package.json"));
const electronPath = path.join(electronPkg, "dist");

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(src, dest) {
  fs.cpSync(src, dest, { recursive: true });
}

function copyUpdaterModules(destNm) {
  const copied = new Set();
  const queue = [{ name: "electron-updater", from: root }];
  fs.mkdirSync(destNm, { recursive: true });

  while (queue.length) {
    const next = queue.shift();
    if (!next || copied.has(next.name)) continue;
    copied.add(next.name);
    const pkgJson = require.resolve(`${next.name}/package.json`, { paths: [next.from, root] });
    const pkgDir = path.dirname(pkgJson);
    const pkg = JSON.parse(fs.readFileSync(pkgJson, "utf8"));
    copyDir(pkgDir, path.join(destNm, next.name));
    for (const dep of Object.keys(pkg.dependencies || {})) {
      queue.push({ name: dep, from: pkgDir });
    }
  }
  console.log(`Copied updater packages: ${[...copied].join(", ")}`);
}

if (!fs.existsSync(path.join(electronPath, "electron.exe"))) {
  console.error("Electron dist not found at", electronPath);
  process.exit(1);
}

const standaloneSrc = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(standaloneSrc, "server.js"))) {
  console.error("Run npm run build && npm run desktop:prepare first");
  process.exit(1);
}

resetDir(outDir);

// Copy Electron runtime, skip default_app.asar (we ship resources/app instead)
fs.mkdirSync(outDir, { recursive: true });
for (const entry of fs.readdirSync(electronPath, { withFileTypes: true })) {
  if (entry.name === "resources" || entry.name === "electron.exe") continue;
  const from = path.join(electronPath, entry.name);
  const to = path.join(outDir, entry.name);
  fs.cpSync(from, to, { recursive: true });
}

const resources = path.join(outDir, "resources");
fs.mkdirSync(resources, { recursive: true });
const electronResources = path.join(electronPath, "resources");
if (fs.existsSync(electronResources)) {
  for (const entry of fs.readdirSync(electronResources, { withFileTypes: true })) {
    if (entry.name === "default_app.asar") continue;
    fs.cpSync(
      path.join(electronResources, entry.name),
      path.join(resources, entry.name),
      { recursive: true }
    );
  }
}

// Write electron.exe under our name with our icon (File Explorer, shortcuts,
// taskbar). Written once from the original: rewriting a freshly copied EXE fails
// while Windows is still scanning it.
const exeDest = path.join(outDir, "Sama Mandi POS.exe");
{
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import("resedit");
  const exe = NtExecutable.from(
    fs.readFileSync(path.join(electronPath, "electron.exe")),
    { ignoreCert: true }
  );
  const res = NtExecutableResource.from(exe);
  const icon = Data.IconFile.from(
    fs.readFileSync(path.join(root, "electron", "icon.ico"))
  );
  for (const group of Resource.IconGroupEntry.fromEntries(res.entries)) {
    Resource.IconGroupEntry.replaceIconsForResource(
      res.entries,
      group.id,
      group.lang,
      icon.icons.map((i) => i.data)
    );
  }
  res.outputResource(exe);
  fs.writeFileSync(exeDest, Buffer.from(exe.generate()));
  console.log("App icon set");
}

// App code (directory form, not asar)
const appDir = path.join(resources, "app");
fs.mkdirSync(appDir, { recursive: true });
copyDir(path.join(root, "electron"), path.join(appDir, "electron"));
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify(
    {
      name: "sama-mandi-pos",
      version: appPackage.version,
      main: "electron/main.js",
    },
    null,
    2
  )
);

// electron-updater is required by the desktop shell, and the manual pack
// does not run electron-builder's dependency copy.
copyUpdaterModules(path.join(appDir, "node_modules"));
fs.writeFileSync(
  path.join(resources, "app-update.yml"),
  [
    "provider: github",
    `owner: ${UPDATE_OWNER}`,
    `repo: ${UPDATE_REPO}`,
    "updaterCacheDirName: sama-mandi-pos-updater",
    "",
  ].join("\n")
);

// Standalone server + deps
const standaloneDest = path.join(resources, "standalone");
copyDir(standaloneSrc, standaloneDest);

const packedNm = path.join(standaloneDest, "_node_modules");
const nm = path.join(standaloneDest, "node_modules");
if (fs.existsSync(packedNm) && !fs.existsSync(nm)) {
  fs.renameSync(packedNm, nm);
  console.log("Restored node_modules in packaged standalone");
}

// Settings are built into the app and electron/main.js sets the database path,
// so the .env file stays on this PC
fs.rmSync(path.join(standaloneDest, ".env"), { force: true });

// Seed DB
const prismaDest = path.join(resources, "prisma");
fs.mkdirSync(prismaDest, { recursive: true });
const dbSrc = path.join(root, "prisma", "dev.db");
if (fs.existsSync(dbSrc)) {
  fs.copyFileSync(dbSrc, path.join(prismaDest, "dev.db"));
}

console.log(`Desktop app ready: ${exeDest}`);
console.log("Launch that EXE to open Sama Mandi POS.");
