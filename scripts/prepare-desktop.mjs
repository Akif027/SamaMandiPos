import fs from "fs";
import path from "path";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");
const staticSrc = path.join(root, ".next", "static");
const staticDest = path.join(standalone, ".next", "static");
const publicSrc = path.join(root, "public");
const publicDest = path.join(standalone, "public");

if (!fs.existsSync(path.join(standalone, "server.js"))) {
  console.error("Missing .next/standalone/server.js. Run next build first.");
  process.exit(1);
}

fs.mkdirSync(path.join(standalone, ".next"), { recursive: true });

if (fs.existsSync(staticSrc)) {
  fs.cpSync(staticSrc, staticDest, { recursive: true });
  console.log("Copied .next/static into standalone");
}

if (fs.existsSync(publicSrc)) {
  fs.cpSync(publicSrc, publicDest, { recursive: true });
  console.log("Copied public into standalone");
}

// electron-builder strips folders named node_modules from extraResources.
// Rename so dependencies are packaged, then Electron renames back on launch.
const nm = path.join(standalone, "node_modules");
const packedNm = path.join(standalone, "_node_modules");
if (fs.existsSync(nm)) {
  fs.rmSync(packedNm, { recursive: true, force: true });
  fs.renameSync(nm, packedNm);
  console.log("Renamed standalone/node_modules -> _node_modules for packaging");
}

const prismaDb = path.join(root, "prisma", "dev.db");
if (!fs.existsSync(prismaDb)) {
  console.warn("Warning: prisma/dev.db not found. Run npm run db:setup first.");
}

console.log("Desktop package assets ready.");
