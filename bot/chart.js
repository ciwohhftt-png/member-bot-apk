'use strict';

/**
 * Chart candlestick bergaya TradingView (tema gelap), digambar sendiri tanpa library apa pun:
 * kanvas piksel + font garis + encoder PNG (zlib bawaan Node). Dipakai untuk lampiran alert harga.
 * Data candle harus asli dari bursa; modul ini hanya menggambar.
 */

const zlib = require('node:zlib');

/* ───────────────────────── PNG ───────────────────────── */

const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// rgb: Uint8Array berisi w*h*3 byte. Filter "Up" supaya area datar mengecil banget setelah dikompres.
function encodePng(w, h, rgb) {
  const stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1);
    raw[o] = 2;
    const row = y * stride;
    for (let x = 0; x < stride; x++) raw[o + 1 + x] = (rgb[row + x] - (y ? rgb[row - stride + x] : 0)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // 8 bit
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ───────────────────────── Font garis (huruf besar, angka, tanda baca) ───────────────────────── */

// Koordinat: tinggi huruf kapital = 1, y ke bawah (0 = atas, 1 = garis dasar). Sudut 0 = kanan, 90 = bawah.
function arc(cx, cy, rx, ry, a0, a1) {
  const n = Math.max(3, Math.ceil(Math.abs(a1 - a0) / 10));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return pts;
}
const tail = (pts) => pts.slice(1);

const GLYPHS = {};
const def = (ch, w, ...p) => {
  GLYPHS[ch] = { w, p };
};
const fill = (ch, w, ...f) => {
  GLYPHS[ch] = { w, p: [], f };
};
const rot180 = (ch, from, w) => {
  GLYPHS[ch] = { w, p: GLYPHS[from].p.map((poly) => poly.map(([x, y]) => [w - x, 1 - y])) };
};

// angka
def('0', 0.56, arc(0.28, 0.5, 0.27, 0.5, 0, 360));
def('1', 0.34, [[0.02, 0.24], [0.3, 0], [0.3, 1]]);
def('2', 0.56, [...arc(0.28, 0.29, 0.26, 0.29, 195, 395), [0, 1], [0.56, 1]]);
def('3', 0.56, [...arc(0.27, 0.25, 0.25, 0.25, 210, 450), ...tail(arc(0.27, 0.75, 0.29, 0.25, 270, 510))]);
def('4', 0.58, [[0.42, 1], [0.42, 0], [0, 0.68], [0.58, 0.68]]);
def('5', 0.56, [[0.52, 0], [0.1, 0], [0.07, 0.46], ...arc(0.27, 0.72, 0.29, 0.28, 238, 510)]);
def('6', 0.56, arc(0.28, 0.69, 0.27, 0.31, 0, 360), arc(0.5, 0.69, 0.49, 0.69, 180, 270));
def('7', 0.56, [[0, 0], [0.56, 0], [0.2, 1]]);
def('8', 0.56, arc(0.28, 0.26, 0.24, 0.26, 0, 360), arc(0.28, 0.75, 0.28, 0.25, 0, 360));
rot180('9', '6', 0.56);

// tanda baca
def('.', 0.06, [[0.03, 1], [0.03, 1]]);
def(',', 0.1, [[0.06, 0.96], [0.01, 1.2]]);
def(':', 0.06, [[0.03, 0.3], [0.03, 0.3]], [[0.03, 0.97], [0.03, 0.97]]);
def('-', 0.34, [[0, 0.55], [0.34, 0.55]]);
def('+', 0.4, [[0, 0.55], [0.4, 0.55]], [[0.2, 0.35], [0.2, 0.75]]);
def('%', 0.64, arc(0.12, 0.2, 0.1, 0.14, 0, 360), arc(0.52, 0.8, 0.1, 0.14, 0, 360), [[0.6, 0], [0.04, 1]]);
def('/', 0.42, [[0.42, 0], [0, 1]]);
def('·', 0.06, [[0.03, 0.5], [0.03, 0.5]]);
def(' ', 0.3);
fill('▲', 0.6, [[0, 0.95], [0.3, 0.05], [0.6, 0.95]]);
fill('▼', 0.6, [[0, 0.05], [0.3, 0.95], [0.6, 0.05]]);

// huruf besar
def('A', 0.64, [[0, 1], [0.32, 0], [0.64, 1]], [[0.12, 0.68], [0.52, 0.68]]);
def('B', 0.56, [[0, 0], [0, 1]], [[0, 0], ...arc(0.34, 0.25, 0.2, 0.25, 270, 450), [0, 0.5]], [[0, 0.5], ...arc(0.34, 0.75, 0.22, 0.25, 270, 450), [0, 1]]);
def('C', 0.62, arc(0.33, 0.5, 0.31, 0.5, 40, 320));
def('D', 0.6, [[0, 0], [0, 1]], [[0, 0], ...arc(0.2, 0.5, 0.4, 0.5, 270, 450), [0, 1]]);
def('E', 0.52, [[0.52, 0], [0, 0], [0, 1], [0.52, 1]], [[0, 0.5], [0.42, 0.5]]);
def('F', 0.5, [[0.5, 0], [0, 0], [0, 1]], [[0, 0.5], [0.4, 0.5]]);
def('G', 0.64, [[0.36, 0.52], ...arc(0.33, 0.5, 0.31, 0.5, 0, 325)]);
def('H', 0.6, [[0, 0], [0, 1]], [[0.6, 0], [0.6, 1]], [[0, 0.5], [0.6, 0.5]]);
def('I', 0.06, [[0.03, 0], [0.03, 1]]);
def('J', 0.46, [[0.46, 0], [0.46, 0.68], ...arc(0.26, 0.68, 0.2, 0.32, 0, 150)]);
def('K', 0.58, [[0, 0], [0, 1]], [[0.56, 0], [0.02, 0.62]], [[0.2, 0.46], [0.6, 1]]);
def('L', 0.5, [[0, 0], [0, 1], [0.5, 1]]);
def('M', 0.74, [[0, 1], [0, 0], [0.37, 0.72], [0.74, 0], [0.74, 1]]);
def('N', 0.6, [[0, 1], [0, 0], [0.6, 1], [0.6, 0]]);
def('O', 0.66, arc(0.33, 0.5, 0.33, 0.5, 0, 360));
def('P', 0.56, [[0, 1], [0, 0], ...arc(0.34, 0.3, 0.22, 0.3, 270, 450), [0, 0.6]]);
def('Q', 0.66, arc(0.33, 0.5, 0.33, 0.5, 0, 360), [[0.4, 0.72], [0.66, 1.03]]);
def('R', 0.58, [[0, 1], [0, 0], ...arc(0.34, 0.3, 0.22, 0.3, 270, 450), [0, 0.6]], [[0.28, 0.6], [0.6, 1]]);
def('S', 0.58, [...arc(0.3, 0.25, 0.27, 0.25, 335, 90), ...tail(arc(0.3, 0.75, 0.29, 0.25, 270, 510))]);
def('T', 0.6, [[0, 0], [0.6, 0]], [[0.3, 0], [0.3, 1]]);
def('U', 0.6, [[0, 0], [0, 0.7], ...arc(0.3, 0.7, 0.3, 0.3, 180, 0), [0.6, 0]]);
def('V', 0.62, [[0, 0], [0.31, 1], [0.62, 0]]);
def('W', 0.84, [[0, 0], [0.19, 1], [0.42, 0.28], [0.65, 1], [0.84, 0]]);
def('X', 0.6, [[0, 0], [0.6, 1]], [[0.6, 0], [0, 1]]);
def('Y', 0.6, [[0, 0], [0.3, 0.5], [0.6, 0]], [[0.3, 0.5], [0.3, 1]]);
def('Z', 0.58, [[0, 0], [0.58, 0], [0, 1], [0.58, 1]]);
{
  const s = GLYPHS.S.p[0];
  GLYPHS.$ = { w: 0.58, p: [s, [[0.29, -0.12], [0.29, 1.12]]] };
}

const GAP = 0.2; // jarak antar huruf, kali tinggi huruf kapital
const glyphOf = (ch) => GLYPHS[ch] || GLYPHS[String(ch).toUpperCase()] || null;

function measure(str, cap) {
  let w = 0;
  for (const ch of String(str)) w += ((glyphOf(ch)?.w ?? 0.4) + GAP) * cap;
  return Math.max(0, w - GAP * cap);
}

/* ───────────────────────── Kanvas ───────────────────────── */

const C = {
  bg: [19, 23, 34],
  grid: [32, 37, 49],
  border: [48, 53, 66],
  text: [178, 181, 190],
  title: [209, 212, 220],
  muted: [125, 129, 141],
  up: [38, 166, 154],
  down: [239, 83, 80],
  white: [255, 255, 255],
};

class Canvas {
  constructor(w, h, bg) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h * 3);
    for (let i = 0; i < this.d.length; i += 3) {
      this.d[i] = bg[0];
      this.d[i + 1] = bg[1];
      this.d[i + 2] = bg[2];
    }
  }

  blend(x, y, c, a) {
    if (a <= 0 || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    const d = this.d;
    if (a >= 1) {
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      return;
    }
    d[i] = Math.round(d[i] + (c[0] - d[i]) * a);
    d[i + 1] = Math.round(d[i + 1] + (c[1] - d[i + 1]) * a);
    d[i + 2] = Math.round(d[i + 2] + (c[2] - d[i + 2]) * a);
  }

  // persegi dengan koordinat bulat (tajam, tanpa blur)
  rect(x, y, w, h, c, a = 1) {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.w, Math.round(x + w));
    const y1 = Math.min(this.h, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) this.blend(xx, yy, c, a);
  }

  // garis putus-putus horizontal setebal 1 piksel
  dashH(x0, x1, y, dash, gap, c, a = 1, thick = 1) {
    for (let x = x0; x < x1; x += dash + gap) this.rect(x, y, Math.min(dash, x1 - x), thick, c, a);
  }

  // persegi bersudut membulat dengan tepi halus
  roundRect(x, y, w, h, r, c, a = 1) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const hx = w / 2 - r;
    const hy = h / 2 - r;
    for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(this.h, Math.ceil(y + h)); yy++) {
      for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(this.w, Math.ceil(x + w)); xx++) {
        const qx = Math.abs(xx + 0.5 - cx) - hx;
        const qy = Math.abs(yy + 0.5 - cy) - hy;
        const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
        this.blend(xx, yy, c, Math.min(1, Math.max(0, 0.5 - dist)) * a);
      }
    }
  }

  // Teks garis. y = garis dasar. Dirender ke masker dulu supaya sambungan garis tidak menumpuk saat transparan.
  text(str, x, y, cap, c, { bold = false, align = 'left', alpha = 1 } = {}) {
    str = String(str);
    const sw = Math.max(1.6, cap * (bold ? 0.15 : 0.105));
    const hw = sw / 2;
    const width = measure(str, cap);
    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    const ox = Math.floor(left - sw - 2);
    const oy = Math.floor(y - cap - sw - 2);
    const bw = Math.ceil(width + sw * 2 + 6);
    const bh = Math.ceil(cap * 1.5 + sw * 2 + 6);
    const mask = new Float32Array(bw * bh);

    const capsule = (x1, y1, x2, y2) => {
      const minX = Math.max(0, Math.floor(Math.min(x1, x2) - hw - 1) - ox);
      const maxX = Math.min(bw - 1, Math.ceil(Math.max(x1, x2) + hw + 1) - ox);
      const minY = Math.max(0, Math.floor(Math.min(y1, y2) - hw - 1) - oy);
      const maxY = Math.min(bh - 1, Math.ceil(Math.max(y1, y2) + hw + 1) - oy);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      for (let yy = minY; yy <= maxY; yy++) {
        for (let xx = minX; xx <= maxX; xx++) {
          const px = xx + ox + 0.5;
          const py = yy + oy + 0.5;
          let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const cov = hw + 0.5 - Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
          if (cov > mask[yy * bw + xx]) mask[yy * bw + xx] = cov >= 1 ? 1 : cov;
        }
      }
    };
    const inside = (poly, px, py) => {
      let ins = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) ins = !ins;
      }
      return ins;
    };
    const polygon = (poly) => {
      const xs = poly.map((p) => p[0]);
      const ys = poly.map((p) => p[1]);
      for (let yy = Math.max(0, Math.floor(Math.min(...ys)) - oy); yy <= Math.min(bh - 1, Math.ceil(Math.max(...ys)) - oy); yy++) {
        for (let xx = Math.max(0, Math.floor(Math.min(...xs)) - ox); xx <= Math.min(bw - 1, Math.ceil(Math.max(...xs)) - ox); xx++) {
          let hit = 0;
          for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) if (inside(poly, xx + ox + (sx + 0.5) / 4, yy + oy + (sy + 0.5) / 4)) hit += 1;
          const cov = hit / 16;
          if (cov > mask[yy * bw + xx]) mask[yy * bw + xx] = cov;
        }
      }
    };

    let cx = left;
    for (const ch of str) {
      const g = glyphOf(ch);
      if (g) {
        for (const poly of g.p) {
          const pts = poly.map(([px, py]) => [cx + px * cap, y - cap + py * cap]);
          for (let k = 0; k < pts.length - 1; k++) capsule(pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]);
        }
        for (const poly of g.f || []) polygon(poly.map(([px, py]) => [cx + px * cap, y - cap + py * cap]));
      }
      cx += ((g?.w ?? 0.4) + GAP) * cap;
    }
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) if (mask[yy * bw + xx] > 0) this.blend(ox + xx, oy + yy, c, mask[yy * bw + xx] * alpha);
    return width;
  }
}

/* ───────────────────────── Util angka & waktu ───────────────────────── */

function niceTicks(lo, hi, target) {
  const raw = (hi - lo) / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) ticks.push(Number(v.toFixed(10)));
  return { ticks, step };
}

const group = (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function fmt(v, dec) {
  const s = Math.abs(v).toFixed(dec);
  const [i, f] = s.split('.');
  return `${v < 0 ? '-' : ''}${group(i)}${f ? `.${f}` : ''}`;
}
const priceDec = (v) => (v >= 100 ? 2 : v >= 10 ? 3 : v >= 1 ? 4 : v >= 0.1 ? 5 : 6);
const stepDec = (step) => Math.min(8, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'];

/* ───────────────────────── Chart ───────────────────────── */

/**
 * @param {object} o
 * @param {{t:number,o:number,h:number,l:number,c:number,v?:number}[]} o.candles urut dari yang paling lama
 * @param {string} o.symbol contoh "BTC/USDT"
 * @param {string} [o.timeframe] contoh "1H"
 * @param {string} [o.source] contoh "BINANCE"
 * @param {string} [o.brand] watermark kecil di kanan atas
 * @param {number} [o.tzMin] selisih zona waktu dari UTC dalam menit (WIB = 420)
 * @returns {Buffer} PNG
 */
function renderCandles({ candles, symbol, timeframe = '1H', source = '', brand = '', tzMin = 420, width = 1200, height = 675 }) {
  const list = (candles || []).filter((k) => [k?.t, k?.o, k?.h, k?.l, k?.c].every(Number.isFinite));
  if (list.length < 5) throw new Error('Data candle terlalu sedikit untuk digambar');
  const n = list.length;
  const S = width / 1000;

  const pad = Math.round(18 * S);
  const capAxis = Math.round(15 * S);
  const capTitle = Math.round(23 * S);
  const capLegend = Math.round(14.5 * S);
  const hdrH = pad + capTitle + Math.round(capLegend * 1.95) + Math.round(14 * S);
  const botH = Math.round(capAxis * 2.9);

  // skala harga: ruang di atas untuk judul, di bawah untuk volume
  const hi = Math.max(...list.map((k) => k.h));
  const lo = Math.min(...list.map((k) => k.l));
  const span = hi - lo || Math.abs(hi) * 0.01 || 1;
  const top = hi + span * 0.07;
  const bot = lo - span * 0.2;
  const plotT = hdrH;
  const plotB = height - botH;
  const plotH = plotB - plotT;
  const { ticks, step } = niceTicks(bot, top, Math.round(plotH / (capAxis * 4.4)));
  const dec = stepDec(step);
  const last = list[n - 1];
  const prev = list[n - 2];
  const up = last.c >= last.o;
  const lastCol = up ? C.up : C.down;
  const pdec = priceDec(last.c);

  const labelW = Math.max(...ticks.map((v) => measure(fmt(v, dec), capAxis)), measure(fmt(last.c, pdec), capAxis));
  const axisW = Math.ceil(labelW + 26 * S);
  const plotL = pad;
  const plotR = width - axisW;
  const plotW = plotR - plotL;
  const Y = (v) => plotT + ((top - v) / (top - bot)) * plotH;
  const slot = plotW / (n + 4);
  const X = (i) => plotL + (i + 0.5) * slot;

  const g = new Canvas(width, height, C.bg);

  // watermark besar yang samar di tengah chart
  if (brand) g.text(brand, plotL + plotW / 2, plotT + plotH * 0.5 + plotH * 0.1, plotH * 0.2, C.title, { align: 'center', bold: true, alpha: 0.05 });

  // garis grid
  for (const v of ticks) g.rect(plotL, Y(v), plotW, 1, C.grid);
  const tzMs = tzMin * 60_000;
  const parts = (t) => {
    const d = new Date(t + tzMs);
    return { h: d.getUTCHours(), day: d.getUTCDate(), mon: d.getUTCMonth() };
  };
  const timeStep = [1, 2, 3, 4, 6, 12, 24].find((s) => s * slot >= 92 * S) || 24;
  const timeTicks = [];
  list.forEach((k, i) => {
    const p = parts(k.t);
    if (p.h % timeStep === 0 && X(i) > plotL + 30 * S) timeTicks.push({ i, p });
  });
  for (const tk of timeTicks) g.rect(Math.round(X(tk.i)), plotT, 1, plotH, C.grid);

  // volume (tembus pandang di dasar chart)
  const vmax = Math.max(...list.map((k) => k.v || 0), 0);
  const bw = Math.max(1, Math.round(slot * 0.68)) | 1;
  const wick = slot >= 9 ? 2 : 1;
  if (vmax > 0) {
    list.forEach((k, i) => {
      const vh = Math.max(1, Math.round(((k.v || 0) / vmax) * plotH * 0.18));
      g.rect(Math.round(X(i)) - (bw - 1) / 2, plotB - vh, bw, vh, k.c >= k.o ? C.up : C.down, 0.34);
    });
  }

  // candle
  list.forEach((k, i) => {
    const col = k.c >= k.o ? C.up : C.down;
    const cx = Math.round(X(i));
    const yH = Math.round(Y(k.h));
    const yL = Math.round(Y(k.l));
    g.rect(cx - Math.floor(wick / 2), yH, wick, Math.max(1, yL - yH), col);
    const yT = Math.round(Math.min(Y(k.o), Y(k.c)));
    const yB = Math.round(Math.max(Y(k.o), Y(k.c)));
    g.rect(cx - (bw - 1) / 2, yT, bw, Math.max(1, yB - yT), col);
  });

  // garis harga terakhir
  const yLast = Y(last.c);
  g.dashH(plotL, plotR, Math.round(yLast), Math.round(4 * S), Math.round(3 * S), lastCol, 0.85);

  // sumbu kanan dan bawah
  g.rect(plotR, plotT, 1, plotH + 1, C.border);
  g.rect(plotL, plotB, plotW + axisW - pad, 1, C.border);
  const tagH = Math.round(capAxis * 2.1);
  for (const v of ticks) {
    const y = Y(v);
    if (Math.abs(y - yLast) < tagH * 0.75) continue; // jangan tabrakan dengan label harga terakhir
    g.text(fmt(v, dec), plotR + 11 * S, y + capAxis / 2, capAxis, C.text);
  }
  g.roundRect(plotR + 2 * S, yLast - tagH / 2, axisW - 4 * S - pad / 2, tagH, 3 * S, lastCol);
  g.text(fmt(last.c, pdec), plotR + 11 * S, yLast + capAxis / 2, capAxis, C.white, { bold: true });

  // label waktu
  for (const tk of timeTicks) {
    const x = X(tk.i);
    const isDay = tk.p.h === 0;
    const label = isDay ? `${tk.p.day} ${MONTHS[tk.p.mon]}` : `${String(tk.p.h).padStart(2, '0')}:00`;
    g.text(label, x, plotB + capAxis * 1.95, capAxis, isDay ? C.title : C.text, { align: 'center', bold: isDay });
  }

  // judul + data candle terakhir (gaya legenda TradingView)
  const head = [symbol, timeframe, source].filter(Boolean).join(' · ');
  g.text(head, pad, pad + capTitle, capTitle, C.title, { bold: true });
  const legendY = pad + capTitle + Math.round(capLegend * 1.95);
  const chg = prev && prev.c ? ((last.c - prev.c) / prev.c) * 100 : ((last.c - last.o) / last.o) * 100;
  const pieces = [
    ['O', C.muted], [fmt(last.o, pdec), lastCol],
    ['H', C.muted], [fmt(last.h, pdec), lastCol],
    ['L', C.muted], [fmt(last.l, pdec), lastCol],
    ['C', C.muted], [fmt(last.c, pdec), lastCol],
    [`${chg >= 0 ? '+' : '-'}${Math.abs(chg).toFixed(2)}%`, lastCol],
  ];
  let lx = pad;
  for (const [s, col] of pieces) {
    lx += g.text(s, lx, legendY, capLegend, col) + capLegend * (/^[OHLC]$/.test(s) ? 0.55 : 1.05);
  }
  if (brand) g.text(brand, width - pad, pad + capTitle, capLegend * 1.15, C.muted, { align: 'right', bold: true });

  return encodePng(width, height, g.d);
}

module.exports = { renderCandles, _internals: { Canvas, C, encodePng, crc32, measure, niceTicks, fmt, priceDec, stepDec, GLYPHS } };
