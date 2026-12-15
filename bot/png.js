'use strict';
/*
 * Perapi foto PNG tanpa dependensi: membuang tepi kosong (warna latar polos) di sekeliling isi.
 * Hanya PNG 8-bit RGB/RGBA tanpa interlace (itu yang dibuat WebBridge). Format lain dikembalikan apa adanya.
 */
const zlib = require('node:zlib');

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function decode(png) {
  if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) return null;
  let p = 8, w = 0, h = 0, depth = 0, tipe = 0, inter = 0;
  const idat = [];
  while (p + 8 <= png.length) {
    const len = png.readUInt32BE(p), type = png.toString('ascii', p + 4, p + 8), d = png.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); depth = d[8]; tipe = d[9]; inter = d[12]; }
    else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (depth !== 8 || inter !== 0 || (tipe !== 2 && tipe !== 6) || !w || !h) return null;
  const bpp = tipe === 6 ? 4 : 3, stride = w * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < (stride + 1) * h) return null;
  const px = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride, up = dst - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0, b = y ? px[up + x] : 0, c = x >= bpp && y ? px[up + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      else if (f !== 0) return null;
      px[dst + x] = v & 255;
    }
  }
  return { w, h, bpp, px };
}

function encode({ w, h, bpp, px }) {
  const stride = w * bpp, rows = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    rows[o] = 1; // filter Sub: lebih kecil untuk tampilan web
    for (let x = 0; x < stride; x++) rows[o + 1 + x] = (px[y * stride + x] - (x >= bpp ? px[y * stride + x - bpp] : 0)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = bpp === 4 ? 6 : 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// Warna latar = warna yang paling sering muncul di keempat tepi gambar
function latar({ w, h, bpp, px }) {
  const hitung = new Map();
  const ambil = (x, y) => { const i = (y * w + x) * bpp; const k = (px[i] >> 3) << 10 | (px[i + 1] >> 3) << 5 | (px[i + 2] >> 3); hitung.set(k, (hitung.get(k) || 0) + 1); };
  for (let x = 0; x < w; x += 3) { ambil(x, 0); ambil(x, h - 1); }
  for (let y = 0; y < h; y += 3) { ambil(0, y); ambil(w - 1, y); }
  let best = 0, key = 0;
  for (const [k, n] of hitung) if (n > best) { best = n; key = k; }
  return [((key >> 10) & 31) << 3 | 4, ((key >> 5) & 31) << 3 | 4, (key & 31) << 3 | 4];
}

// Ubah ukuran (bilinear). Dipakai untuk meluruskan foto yang tertarik ke samping dan membatasi ukuran.
function ubah({ w, h, bpp, px }, nw, nh) {
  const out = Buffer.alloc(nw * nh * bpp), xr = w / nw, yr = h / nh;
  for (let y = 0; y < nh; y++) {
    const sy = Math.max(0, (y + 0.5) * yr - 0.5), y0 = Math.min(h - 1, Math.floor(sy)), y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < nw; x++) {
      const sx = Math.max(0, (x + 0.5) * xr - 0.5), x0 = Math.min(w - 1, Math.floor(sx)), x1 = Math.min(w - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < bpp; c++) {
        const a = px[(y0 * w + x0) * bpp + c], b = px[(y0 * w + x1) * bpp + c], d = px[(y1 * w + x0) * bpp + c], e = px[(y1 * w + x1) * bpp + c];
        out[(y * nw + x) * bpp + c] = Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy);
      }
    }
  }
  return { w: nw, h: nh, bpp, px: out };
}

// Kotak penanda 8x8 piksel CSS berwarna magenta yang ditaruh sekitar sudut kiri-atas foto (lihat gulirBlok di sites.js).
// Di foto yang benar ia persegi; kalau gambarnya tertarik, bentuknya melebar/memanjang: rasio itulah tingkat tarikannya.
function cariPenanda({ w, h, bpp, px }) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0;
  for (let y = 0; y < Math.min(h, 140); y++) for (let x = 0; x < Math.min(w, 140); x++) {
    const i = (y * w + x) * bpp, r = px[i], g = px[i + 1], b = px[i + 2], m = Math.min(r, b);
    if (m > 120 && g < m * 0.5 && Math.abs(r - b) < 60) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (n < 8) return null;
  const pw = x1 - x0 + 1, ph = y1 - y0 + 1;
  if (pw < 3 || ph < 2 || n < pw * ph * 0.6) return null; // bukan persegi penuh: mungkin bagian dari isi halaman
  return { x0, y0, x1, y1, pw, ph };
}

/**
 * Rapikan foto: (1) hapus kotak penanda, (2) buang tepi kosong, (3) luruskan kalau tertarik ke samping/atas-bawah,
 * (4) batasi ukuran. Hasil: { png, dipangkas, kosong, k, penanda, dari, jadi, kosongBawah }.
 * k = lebar/tinggi kotak penanda (1 = benar, >1 = tertarik ke samping).
 */
function rapikan(png, { pad = 18, tol = 14, minW = 280, minH = 110, maks = 2000, ambangK = 0.12 } = {}) {
  let img;
  try { img = decode(png); } catch { img = null; }
  if (!img) return { png, dipangkas: false };
  const { w, h, bpp, px } = img, [br, bg, bb] = latar(img);
  const dari = { w, h };
  let k = 1;
  const pn = cariPenanda(img);
  if (pn) {
    k = pn.pw / pn.ph;
    const nilai = [br, bg, bb];
    for (let y = Math.max(0, pn.y0 - 1); y <= Math.min(h - 1, pn.y1 + 1); y++) for (let x = Math.max(0, pn.x0 - 1); x <= Math.min(w - 1, pn.x1 + 1); x++) for (let c = 0; c < 3; c++) px[(y * w + x) * bpp + c] = nilai[c];
  }
  const beda = (i) => Math.abs(px[i] - br) > tol || Math.abs(px[i + 1] - bg) > tol || Math.abs(px[i + 2] - bb) > tol;
  let top = h, bottom = -1, left = w, right = -1;
  for (let y = 0; y < h; y++) {
    let ada = false;
    for (let x = 0; x < w; x++) {
      if (beda((y * w + x) * bpp)) { ada = true; if (x < left) left = x; if (x > right) right = x; }
    }
    if (ada) { if (y < top) top = y; bottom = y; }
  }
  if (bottom < 0) return { png, dipangkas: false, kosong: true, k, penanda: pn && { pw: pn.pw, ph: pn.ph } }; // seluruh gambar polos
  const x0 = Math.max(0, left - pad), x1 = Math.min(w, right + 1 + pad), y0 = Math.max(0, top - pad), y1 = Math.min(h, bottom + 1 + pad);
  const cw = x1 - x0, ch = y1 - y0, kosongBawah = (h - 1 - bottom) / h;
  let cur = img, dipangkas = false;
  if (cw >= minW && ch >= minH && (cw * ch) / (w * h) <= 0.92) {
    const out = Buffer.alloc(cw * ch * bpp);
    for (let y = 0; y < ch; y++) px.copy(out, y * cw * bpp, ((y0 + y) * w + x0) * bpp, ((y0 + y) * w + x0 + cw) * bpp);
    cur = { w: cw, h: ch, bpp, px: out };
    dipangkas = true;
  }
  let diluruskan = false;
  if (pn && Math.abs(k - 1) > ambangK && k > 0.2 && k < 8) {
    // x sudah punya piksel lebih banyak: tarik tinggi (k>1) atau lebar (k<1) supaya bentuknya benar lagi
    cur = k > 1 ? ubah(cur, cur.w, Math.round(cur.h * k)) : ubah(cur, Math.round(cur.w / k), cur.h);
    diluruskan = true;
  }
  if (cur.w > maks || cur.h > maks) { const f = Math.min(maks / cur.w, maks / cur.h); cur = ubah(cur, Math.round(cur.w * f), Math.round(cur.h * f)); }
  if (!dipangkas && !diluruskan && cur === img && !pn) return { png, dipangkas: false, kosongBawah, k };
  return { png: encode(cur), dipangkas, diluruskan, k, penanda: pn && { pw: pn.pw, ph: pn.ph }, dari, jadi: { w: cur.w, h: cur.h }, kosongBawah };
}

module.exports = { rapikan, decode, encode, ubah };
