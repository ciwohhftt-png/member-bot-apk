'use strict';
// Jembatan ke browser (WebView) di dalam APK. Alamat + kunci ada di files/web.json (dibuat BotService).
const fs = require('node:fs');
const path = require('node:path');
const INFO = path.join(__dirname, '..', 'web.json');

function info() {
  try { return JSON.parse(fs.readFileSync(INFO, 'utf8')); }
  catch { throw new Error('Browser aplikasi belum aktif. Pasang APK terbaru, lalu tekan Simpan & Jalankan.'); }
}

async function bukaHalaman(url, waitMs = 2000) {
  const { port, key } = info();
  const res = await fetch(`http://127.0.0.1:${port}/open?url=${encodeURIComponent(url)}&wait=${waitMs}`, {
    headers: { 'x-key': key },
    signal: AbortSignal.timeout(50_000)
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Gagal membuka halaman.');
  return data;
}

// Screenshot halaman → Buffer PNG
async function foto(url, { wait = 8000, y = 0, h = 1080, pre = '', clip = '' } = {}) {
  const { port, key } = info();
  const res = await fetch(`http://127.0.0.1:${port}/shot?url=${encodeURIComponent(url)}&wait=${wait}&y=${y}&h=${h}&pre=${encodeURIComponent(pre)}&clip=${encodeURIComponent(clip)}`, {
    headers: { 'x-key': key },
    signal: AbortSignal.timeout(70_000)
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Gagal screenshot.');
  const gambar = fs.readFileSync(data.file);
  fs.rmSync(data.file, { force: true });
  return gambar;
}

const bersih = (t) => String(t || '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// Cari lewat DuckDuckGo (versi HTML). Hasil: [{ judul, url }]
async function cari(kata) {
  const d = await bukaHalaman('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(kata), 1000);
  const out = [];
  const seen = new Set();
  for (const [teks, href] of d.links || []) {
    let u;
    try { u = new URL(href); } catch { continue; }
    if (u.hostname.endsWith('duckduckgo.com') && u.pathname === '/l/') {
      const target = u.searchParams.get('uddg');
      if (!target) continue;
      u = new URL(target);
    } else continue;
    if (!teks || seen.has(u.href)) continue;
    seen.add(u.href);
    out.push({ judul: teks, url: u.href });
    if (out.length >= 8) break;
  }
  return out;
}

module.exports = { bukaHalaman, cari, bersih, foto };
