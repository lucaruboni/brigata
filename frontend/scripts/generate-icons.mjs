// Genera le icone PNG dell'app (pittogramma originale: cappello da cuoco stilizzato).
// Uso: npm run icons   (scrive in public/)
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(out, { recursive: true });

const BG = [20, 83, 45]; // verde scuro
const FG = [251, 247, 240]; // crema
const ACC = [245, 158, 11]; // ambra

function crc32(buf) {
  let c,
    crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const SS = 3; // supersampling per bordi morbidi
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const p = pixel((x + (sx + 0.5) / SS) / size, (y + (sy + 0.5) / SS) / size);
          r += p[0] * p[3];
          g += p[1] * p[3];
          b += p[2] * p[3];
          a += p[3];
        }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const n = SS * SS;
      raw[o] = a ? Math.round(r / a) : 0;
      raw[o + 1] = a ? Math.round(g / a) : 0;
      raw[o + 2] = a ? Math.round(b / a) : 0;
      raw[o + 3] = Math.round((a / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const inCircle = (x, y, cx, cy, r) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const inRRect = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

// scale: dimensione del pittogramma rispetto all'icona (1 = pieno, 0.7 = zona sicura maskable)
function icon({ rounded, scale }) {
  return (u, v) => {
    if (rounded && !inRRect(u, v, 0, 0, 1, 1, 0.2)) return [0, 0, 0, 0];
    // coordinate nel sistema del pittogramma (0..1 centrato)
    const x = (u - 0.5) / scale + 0.5;
    const y = (v - 0.5) / scale + 0.5;
    const hat =
      inCircle(x, y, 0.36, 0.38, 0.17) ||
      inCircle(x, y, 0.5, 0.3, 0.2) ||
      inCircle(x, y, 0.64, 0.38, 0.17) ||
      inRRect(x, y, 0.3, 0.4, 0.7, 0.66, 0.02);
    const band = inRRect(x, y, 0.3, 0.68, 0.7, 0.78, 0.03);
    if (band) return [...ACC, 1];
    if (hat) return [...FG, 1];
    return [...BG, 1];
  };
}

const files = {
  "icon-192.png": [192, icon({ rounded: true, scale: 1 })],
  "icon-512.png": [512, icon({ rounded: true, scale: 1 })],
  "icon-maskable-192.png": [192, icon({ rounded: false, scale: 0.72 })],
  "icon-maskable-512.png": [512, icon({ rounded: false, scale: 0.72 })],
  "apple-touch-icon.png": [180, icon({ rounded: false, scale: 0.86 })],
};
for (const [name, [size, fn]] of Object.entries(files)) {
  writeFileSync(join(out, name), png(size, fn));
  console.log("scritto", name);
}
writeFileSync(
  join(out, "favicon.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#14532d"/><g fill="#fbf7f0"><circle cx="36" cy="38" r="17"/><circle cx="50" cy="30" r="20"/><circle cx="64" cy="38" r="17"/><rect x="30" y="40" width="40" height="26" rx="2"/></g><rect x="30" y="68" width="40" height="10" rx="3" fill="#f59e0b"/></svg>\n`,
);
