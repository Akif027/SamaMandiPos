const QR_SRC = "/payment-qr.jpg";
const RASTER_WIDTH = 320;

let dataUrlCache: Promise<string> | null = null;
let rasterCache: Promise<Uint8Array | null> | null = null;

function loadQrImage() {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Payment QR image failed to load"));
    img.src = QR_SRC;
  });
}

export function paymentQrDataUrl() {
  if (!dataUrlCache) {
    dataUrlCache = fetch(QR_SRC)
      .then((res) => {
        if (!res.ok) throw new Error("Payment QR image missing");
        return res.blob();
      })
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("Payment QR image could not be read"));
            reader.readAsDataURL(blob);
          })
      )
      .catch((error) => {
        dataUrlCache = null;
        throw error;
      });
  }
  return dataUrlCache;
}

export async function billHtmlWithPaymentQr(html: string) {
  try {
    const src = await paymentQrDataUrl();
    const block = `<div class="center qr"><img src="${src}" alt="UPI payment QR" /></div>`;
    return html.replace("</body>", `${block}</body>`);
  } catch {
    return html;
  }
}

function rasterFromImage(img: HTMLImageElement) {
  const width = RASTER_WIDTH;
  const height = Math.max(1, Math.round((img.height / img.width) * width));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const bytesPerRow = width / 8;
  const data = new Uint8Array(8 + bytesPerRow * height);
  data[0] = 0x1d;
  data[1] = 0x76;
  data[2] = 0x30;
  data[3] = 0x00;
  data[4] = bytesPerRow & 0xff;
  data[5] = (bytesPerRow >> 8) & 0xff;
  data[6] = height & 0xff;
  data[7] = (height >> 8) & 0xff;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const lum = pixels[i]! * 0.299 + pixels[i + 1]! * 0.587 + pixels[i + 2]! * 0.114;
      if (lum < 180) {
        data[8 + y * bytesPerRow + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
  }
  return data;
}

export function paymentQrRaster() {
  if (!rasterCache) {
    rasterCache = loadQrImage()
      .then((img) => rasterFromImage(img))
      .catch(() => {
        rasterCache = null;
        return null;
      });
  }
  return rasterCache;
}
