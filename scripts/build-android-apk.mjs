import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";

const root = process.cwd();
const androidDir = path.join(root, "android");
const outDir = path.join(root, "MobileApp");
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
  path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk");

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(androidDir, "local.properties"),
  `sdk.dir=${sdk.replace(/\\/g, "/")}\n`
);

const isWin = process.platform === "win32";
const gradlew = path.join(androidDir, isWin ? "gradlew.bat" : "gradlew");
const result = spawnSync(gradlew, ["assembleDebug"], {
  cwd: androidDir,
  stdio: "inherit",
  env: {
    ...process.env,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
  },
  shell: isWin,
});

if (result.status !== 0) {
  process.exit(result.status || 1);
}

const apkSrc = path.join(
  androidDir,
  "app",
  "build",
  "outputs",
  "apk",
  "debug",
  "app-debug.apk"
);
const apkDest = path.join(outDir, "SamaMandiPOS.apk");
fs.copyFileSync(apkSrc, apkDest);
console.log(`\nAndroid APK ready: ${apkDest}`);
console.log("Firebase-only APK: login with phone + PIN (no PC IP).");
console.log("First: on Windows POS → Settings → Upload outlet to Firebase.");
