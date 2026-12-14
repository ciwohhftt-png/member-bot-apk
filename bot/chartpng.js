'use strict';
// Chart candlestick bergaya TradingView gelap, dibuat murni JS (tanpa library) → PNG.
// Dirender 2x lalu diperkecil supaya garis halus.
const zlib = require('node:zlib');

const W = 1280, H = 720, SS = 2;
const C = {
  bg: [19, 23, 34], grid: [42, 46, 57], text: [209, 212, 220], dim: [120, 123, 134],
  up: [38, 166, 154], down: [239, 83, 80],
  ema: { 13: [255, 235, 59], 21: [255, 152, 0], 34: [76, 175, 80], 50: [33, 150, 243], 100: [171, 71, 188], 200: [255, 255, 255] }
};

// Font piksel 5x7: tiap karakter 7 baris, '#' = isi
const FONT = {};
const G = (ch, rows) => { FONT[ch] = rows.split('/'); };
G('0', '.###./#...#/#..##/#.#.#/##..#/#...#/.###.'); G('1', '..#../.##../..#../..#../..#../..#../.###.');
G('2', '.###./#...#/....#/...#./..#../.#.../#####'); G('3', '.###./#...#/....#/..##./....#/#...#/.###.');
G('4', '...#./..##./.#.#./#..#./#####/...#./...#.'); G('5', '#####/#..../####./....#/....#/#...#/.###.');
G('6', '..##./.#.../#..../####./#...#/#...#/.###.'); G('7', '#####/....#/...#./..#../.#.../.#.../.#...');
G('8', '.###./#...#/#...#/.###./#...#/#...#/.###.'); G('9', '.###./#...#/#...#/.####/....#/...#./.##..');
G('A', '.###./#...#/#...#/#####/#...#/#...#/#...#'); G('B', '####./#...#/#...#/####./#...#/#...#/####.');
G('C', '.###./#...#/#..../#..../#..../#...#/.###.'); G('D', '####./#...#/#...#/#...#/#...#/#...#/####.');
G('E', '#####/#..../#..../####./#..../#..../#####'); G('F', '#####/#..../#..../####./#..../#..../#....');
G('G', '.###./#...#/#..../#.###/#...#/#...#/.###.'); G('H', '#...#/#...#/#...#/#####/#...#/#...#/#...#');
G('I', '.###./..#../..#../..#../..#../..#../.###.'); G('J', '..###/...#./...#./...#./...#./#..#./.##..');
G('K', '#...#/#..#./#.#../##.../#.#../#..#./#...#'); G('L', '#..../#..../#..../#..../#..../#..../#####');
G('M', '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#'); G('N', '#...#/##..#/#.#.#/#..##/#...#/#...#/#...#');
G('O', '.###./#...#/#...#/#...#/#...#/#...#/.###.'); G('P', '####./#...#/#...#/####./#..../#..../#....');
G('Q', '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#'); G('R', '####./#...#/#...#/####./#.#../#..#./#...#');
G('S', '.####/#..../#..../.###./....#/....#/####.'); G('T', '#####/..#../..#../..#../..#../..#../..#..');
G('U', '#...#/#...#/#...#/#...#/#...#/#...#/.###.'); G('V', '#...#/#...#/#...#/#...#/#...#/.#.#./..#..');
G('W', '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#'); G('X', '#...#/#...#/.#.#./..#../.#.#./#...#/#...#');
G('Y', '#...#/#...#/.#.#./..#../..#../..#../..#..'); G('Z', '#####/....#/...#./..#../.#.../#..../#####');
G('.', '...../...../...../...../...../.##../.##..'); G('-', '...../...../...../#####/...../...../.....');
G(':', '...../.##../.##../...../.##../.##../.....'); G('/', '....#/....#/...#./..#../.#.../#..../#....');
G('%', '##..#/##..#/...#./..#../.#.../#..##/#..##'); G('+', '...../..#../..#../#####/..#../..#../.....');
G(' ', '...../...../...../...../...../...../.....');

function makeCanvas() {
  const w = W * SS, h = H * SS;
  const buf = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) { buf[i * 3] = C.bg[0]; buf[i * 3 + 1] = C.bg[1]; buf[i * 3 + 2] = C.bg[2]; }
  const rect = (x, y, rw, rh, col, a = 1) => {
    let x0 = Math.max(0, Math.round(x * SS)), y0 = Math.max(0, Math.round(y * SS));
    let x1 = Math.min(w, Math.round((x + rw) * SS)), y1 = Math.min(h, Math.round((y + rh) * SS));
    if (x1 <= x0) x1 = Math.min(w, x0 + 1);
    if (y1 <= y0) y1 = Math.min(h, y0 + 1);
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
      const o = (yy * w + xx) * 3;
      buf[o] = buf[o] * (1 - a) + col[0] * a; buf[o + 1] = buf[o + 1] * (1 - a) + col[1] * a; buf[o + 2] = buf[o + 2] * (1 - a) + col[2] * a;
    }
  };
  const hline = (x0, x1, y, col, t = 1, a = 1) => rect(x0, y - t / 2, x1 - x0, t, col, a);
  const vline = (x, y0, y1, col, t = 1) => rect(x - t / 2, y0, t, y1 - y0, col);
  const line = (x0, y0, x1, y1, col, t = 1.5) => {
    const dx = x1 - x0, dy = y1 - y0, n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * SS));
    for (let i = 0; i <= n; i++) rect(x0 + (dx * i) / n - t / 2, y0 + (dy * i) / n - t / 2, t, t, col);
  };
  const text = (s, x, y, scale, col, align = 'left') => {
    s = String(s).toUpperCase();
    const cw = 6 * scale;
    let cx = align === 'right' ? x - s.length * cw : align === 'center' ? x - (s.length * cw) / 2 : x;
    for (const ch of s) {
      const g = FONT[ch] || FONT[' '];
      for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c] === '#') rect(cx + c * scale, y + r * scale, scale, scale, col);
      cx += cw;
    }
  };
  return { buf, w, h, rect, hline, vline, line, text };
}

// Turunkan 2x → 1x (rata-rata 2x2)
function downscale(buf, w, h) {
  const ow = w / SS, oh = h / SS, out = Buffer.alloc(ow * oh * 3);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) for (let c = 0; c < 3; c++) {
    let s = 0;
    for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) s += buf[((y * SS + dy) * w + x * SS + dx) * 3 + c];
    out[(y * ow + x) * 3 + c] = Math.round(s / (SS * SS));
  }
  return { out, ow, oh };
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

const fmt = (p) => {
  const a = Math.abs(p);
  const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.1 ? 4 : a >= 0.01 ? 5 : 6;
  return p.toFixed(d);
};

// candles: [{t,o,h,l,c,v}], emas: {13:[..],...} sejajar dengan candles (null kalau belum ada)
function renderChart({ symbol, tf, candles, emas, show = 90, label = '' }) {
  const cv = makeCanvas();
  const n = Math.min(show, candles.length), off = candles.length - n;
  const view = candles.slice(off);
  const L = 16, R = 1280 - 96, T = 64, B = 720 - 34, volH = 110, mainB = B - volH - 10;
  let hi = -Infinity, lo = Infinity, vmax = 0;
  view.forEach((k) => { hi = Math.max(hi, k.h); lo = Math.min(lo, k.l); vmax = Math.max(vmax, k.v); });
  for (const p of Object.keys(emas || {})) for (let i = off; i < candles.length; i++) { const v = emas[p][i]; if (v != null) { hi = Math.max(hi, v); lo = Math.min(lo, v); } }
  const pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
  const Y = (p) => T + ((hi - p) / (hi - lo)) * (mainB - T);
  const step = (R - L) / n, bw = Math.max(2, step * 0.7);
  const X = (i) => L + step * (i + 0.5);

  for (let g = 0; g <= 5; g++) {
    const p = lo + ((hi - lo) * g) / 5, y = Y(p);
    cv.hline(L, R, y, C.grid, 1);
    cv.text(fmt(p), R + 8, y - 5, 1.6, C.dim);
  }
  view.forEach((k, i) => {
    const col = k.c >= k.o ? C.up : C.down, x = X(i);
    cv.vline(x, Y(k.h), Y(k.l), col, 1.4);
    const y1 = Y(Math.max(k.o, k.c)), y2 = Y(Math.min(k.o, k.c));
    cv.rect(x - bw / 2, y1, bw, Math.max(1, y2 - y1), col);
    cv.rect(x - bw / 2, B - (k.v / vmax) * volH, bw, (k.v / vmax) * volH, col, 0.55);
  });
  for (const p of Object.keys(emas || {})) {
    let px = null, py = null;
    for (let i = 0; i < n; i++) {
      const v = emas[p][off + i];
      if (v == null) { px = null; continue; }
      const x = X(i), y = Y(v);
      if (px != null) cv.line(px, py, x, y, C.ema[p] || C.text, 1.5);
      px = x; py = y;
    }
  }
  const last = view[n - 1], ly = Y(last.c), lc = last.c >= last.o ? C.up : C.down;
  cv.hline(L, R, ly, lc, 1, 0.5);
  cv.rect(R + 2, ly - 9, 92, 18, lc);
  cv.text(fmt(last.c), R + 8, ly - 5, 1.6, [255, 255, 255]);

  cv.text(`${symbol} ${tf.toUpperCase()}`, L + 6, 14, 3, C.text);
  if (label) cv.text(label, L + 6, 42, 1.8, C.dim);
  let lx = 1280 - 96 - 6 * 74;
  for (const p of Object.keys(C.ema)) { cv.rect(lx, 18, 10, 10, C.ema[p]); cv.text(`EMA${p}`, lx + 14, 19, 1.4, C.dim); lx += 74; }
  return encodePng(...(() => { const d = downscale(cv.buf, cv.w, cv.h); return [d.out, d.ow, d.oh]; })());
}

module.exports = { renderChart, fmt };
