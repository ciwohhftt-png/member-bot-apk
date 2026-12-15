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

// Satu kali buka halaman → foto DAN data dari tampilan yang sama.
// Hasil: { png: Buffer|null, fotoError, data, title, url, waktu }
async function ambil(url, { wait = 8000, y = 0, h = 1080, pre = '', clip = '', js = '' } = {}) {
  const { port, key } = info();
  const q = new URLSearchParams({ url, wait, y, h, pre, clip, js });
  const res = await fetch(`http://127.0.0.1:${port}/shot?${q.toString().replace(/\+/g, '%20')}`, {
    headers: { 'x-key': key },
    signal: AbortSignal.timeout(150_000) // termasuk antre kalau browser sedang dipakai
  });
  const r = await res.json();
  if (!r.ok) throw new Error(r.error || 'Gagal screenshot.');
  let png = null;
  if (r.file) {
    png = fs.readFileSync(r.file);
    fs.rmSync(r.file, { force: true });
  }
  let data = null;
  try { data = r.data ? JSON.parse(r.data) : null; } catch { /* skrip halaman gagal */ }
  return { png, fotoError: r.fotoError || '', data, title: r.title || '', url: r.url || url, waktu: Date.now() };
}

// Screenshot halaman → Buffer PNG
async function foto(url, opsi = {}) {
  const r = await ambil(url, opsi);
  if (!r.png) throw new Error(r.fotoError || 'Gagal screenshot.');
  return r.png;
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

module.exports = { bukaHalaman, cari, bersih, foto, ambil };
