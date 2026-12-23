// Builds every app icon and logo from src/components/logo/Logo.png.
// Run again with `npm run icons` if the logo changes.
import fs from "fs";
import path from "path";
import sharp from "sharp";

const root = process.cwd();
const source = path.join(root, "src", "components", "logo", "Logo.png");
const res = path.join(root, "android", "app", "src", "main", "res");
// The logo text is unreadable at icon size, so icons show only the camel
const CAMEL = { left: 602, top: 187, width: 326, height: 256 };

/** Camel on white. `fill` is how much of the icon it covers, `radius` rounds the corners. */
async function icon(size, { fill = 0.86, radius = 0.2, background = true } = {}) {
  const inner = Math.round(size * fill);
  const camel = await sharp(source)
    .extract(CAMEL)
    .resize(inner, inner, { fit: "contain", background: "#0000" })
    .png()
    .toBuffer();
  const base = background
    ? Buffer.from(
        `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${size * radius}" fill="#fff"/></svg>`
      )
    : { create: { width: size, height: size, channels: 4, background: "#0000" } };
  return sharp(base).composite([{ input: camel }]).png().toBuffer();
}

/** Windows .ico holding one PNG per size. */
async function ico(sizes) {
  const images = await Promise.all(sizes.map((s) => icon(s, { fill: 0.96 })));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((image, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(sizes[i] % 256, at);
    header.writeUInt8(sizes[i] % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(image.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

const logo = await sharp(source)
  .trim({ threshold: 40 })
  .resize({ width: 720 })
  .png({ compressionLevel: 9 })
  .toBuffer();
const windowsIcon = await ico([16, 24, 32, 48, 64, 128, 256]);

const files = {
  "public/logo.png": logo,
  "public/icon-192.png": await icon(192),
  "public/icon-512.png": await icon(512),
  "src/app/favicon.ico": windowsIcon,
  "electron/icon.ico": windowsIcon,
  "mobile/public/logo.png": logo,
  "mobile/public/icon.png": await icon(192),
};
for (const [file, data] of Object.entries(files)) {
  fs.writeFileSync(path.join(root, file), data);
}

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, scale] of Object.entries(densities)) {
  const dir = path.join(res, `mipmap-${name}`);
  fs.writeFileSync(path.join(dir, "ic_launcher.png"), await icon(48 * scale));
  fs.writeFileSync(
    path.join(dir, "ic_launcher_round.png"),
    await icon(48 * scale, { fill: 0.7, radius: 0.5 })
  );
  // Android crops the outer third of this one to the phone's icon shape
  fs.writeFileSync(
    path.join(dir, "ic_launcher_foreground.png"),
    await icon(108 * scale, { fill: 0.54, background: false })
  );
}
console.log("Icons updated from", path.relative(root, source));
