// Generates fake captcha PNGs (digits + noise) for the demo captchas. No real images.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { db } = require("./db");
const { DATASET_DIR } = require("./captchas");

const W = 120, H = 40, S = 3; // 5x7 digit font scaled by S
const FONT = {
  0: ["01110","10001","10011","10101","11001","10001","01110"],
  1: ["00100","01100","00100","00100","00100","00100","01110"],
  2: ["01110","10001","00001","00010","00100","01000","11111"],
  3: ["11110","00001","00001","01110","00001","00001","11110"],
  4: ["00010","00110","01010","10010","11111","00010","00010"],
  5: ["11111","10000","11110","00001","00001","10001","01110"],
  6: ["00110","01000","10000","11110","10001","10001","01110"],
  7: ["11111","00001","00010","00100","01000","01000","01000"],
  8: ["01110","10001","10001","01110","10001","10001","01110"],
  9: ["01110","10001","10001","01111","00001","00010","01100"],
};
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
function png(text, seed) {
  const px = Buffer.alloc(W * H, 235); // light gray background (grayscale)
  const rnd = (n) => Math.floor(Math.random() * n);
  for (let i = 0; i < 250; i++) px[rnd(W * H)] = 150 + rnd(80);
  for (let l = 0; l < 4; l++) { // noise lines
    let x = rnd(W), y = rnd(H); const dx = rnd(5) - 2 || 1, dy = rnd(3) - 1;
    for (let k = 0; k < 90; k++) { if (x >= 0 && x < W && y >= 0 && y < H) px[y * W + x] = 120; x += dx; y += dy; }
  }
  [...text].forEach((ch, i) => {
    const ox = 10 + i * 26, oy = 8 + rnd(5);
    FONT[ch].forEach((row, ry) => [...row].forEach((v, rx) => {
      if (v !== "1") return;
      for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) {
        const x = ox + rx * S + b, y = oy + ry * S + a;
        if (x < W && y < H) px[y * W + x] = 40 + rnd(40);
      }
    }));
  });
  const raw = Buffer.alloc((W + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W + 1)] = 0; px.copy(raw, y * (W + 1) + 1, y * W, (y + 1) * W); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

fs.mkdirSync(path.join(DATASET_DIR, "captchas"), { recursive: true });
const rows = db.prepare("SELECT id, ocr_candidates FROM captchas WHERE sha1 IN (SELECT sha1 FROM captchas) AND path LIKE 'demo/%'").all();
const upd = db.prepare("UPDATE captchas SET path = ? WHERE id = ?");
db.transaction(() => {
  for (const r of rows) {
    let text = "0000"; try { text = JSON.parse(r.ocr_candidates)[0]; } catch {}
    const rel = `captchas/${String(r.id).padStart(6, "0")}.png`;
    fs.writeFileSync(path.join(DATASET_DIR, rel), png(String(text).slice(0, 4), r.id));
    upd.run(rel, r.id);
  }
})();
console.log("Fake captcha images generated: " + rows.length);
