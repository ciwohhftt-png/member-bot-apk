'use strict';
// Hitungan murni (tanpa internet, tanpa AI): teks tabel → angka → temuan. Angka tidak pernah ditebak.

const KALI = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };

// "−$3.64M" → -3640000, "+0.53%" → 0.53, "-" → null
function angka(s) {
  const m = /([+\-−–])?\s*\$?\s*(\d[\d,]*(?:\.\d+)?)\s*([kmbt])?(?![a-z])/i.exec(String(s ?? ''));
  if (!m) return null;
  const n = parseFloat(m[2].replace(/,/g, '')) * (m[3] ? KALI[m[3].toLowerCase()] : 1);
  return m[1] && m[1] !== '+' ? -n : n;
}
const persen = (s) => {
  const m = /([+\-−–])?\s*(\d[\d,]*(?:\.\d+)?)\s*%/.exec(String(s ?? ''));
  return m ? (m[1] && m[1] !== '+' ? -1 : 1) * parseFloat(m[2].replace(/,/g, '')) : null;
};

const kolom = (header, kata) => header.findIndex((h) => String(h).toLowerCase().includes(kata.toLowerCase()));

function netflow({ header, rows }) {
  const ix = {
    koin: kolom(header, 'coin'), harga: kolom(header, 'price'), net: kolom(header, 'net flow'),
    setor: kolom(header, 'deposits'), tarik: kolom(header, 'withdrawals'),
    suplai: kolom(header, 'supply'), pusat: kolom(header, 'concentration')
  };
  if (ix.koin < 0 || ix.net < 0) return [];
  return rows.map((r) => {
    const teks = String(r[ix.koin] || '').trim();
    const simbol = (/^[A-Z0-9]{2,12}(?![a-z])/.exec(teks.replace(/^\d+\s+/, '')) || [])[0];
    let sym = simbol || '', nama = teks.replace(/^\d+\s+/, '');
    // "UNIUniswap" tanpa spasi: huruf besar menempel ke nama
    const tempel = /^([A-Z0-9]{2,12}?)([A-Z][a-z].*)$/.exec(nama);
    if (tempel) [, sym, nama] = tempel; else nama = nama.slice(sym.length).trim();
    nama = nama.replace(/(Binance|Perp|Spot|·).*$/, '').trim();
    return {
      sym, nama: nama || sym,
      harga: angka(r[ix.harga]), ubah: persen(r[ix.harga]),
      net: angka(r[ix.net]), setor: angka(r[ix.setor]), tarik: angka(r[ix.tarik]),
      suplai: persen(r[ix.suplai]), pusat: persen(r[ix.pusat]),
      asli: { harga: String(r[ix.harga] || ''), net: String(r[ix.net] || ''), suplai: String(r[ix.suplai] || ''), pusat: String(r[ix.pusat] || '') }
    };
  }).filter((x) => x.sym && x.net != null);
}

// Akumulasi = lebih banyak ditarik dari exchange; distribusi = lebih banyak disetor.
function golongkan(baris, minUsd = 250_000) {
  const urut = (a, b) => Math.abs(b.net) - Math.abs(a.net);
  const akumulasi = baris.filter((x) => x.net <= -minUsd).sort(urut);
  const distribusi = baris.filter((x) => x.net >= minUsd).sort(urut);
  const curiga = [];
  for (const x of baris) {
    const alasan = [];
    if (x.pusat >= 85 && (Math.abs(x.suplai ?? 0) >= 1 || Math.abs(x.net) >= 1_000_000)) alasan.push(`aliran besar terkumpul di sedikit alamat (${x.asli.pusat})`);
    if (Math.abs(x.suplai ?? 0) >= 2) alasan.push(`porsi suplai yang bergerak besar (${x.asli.suplai})`);
    if (Math.abs(x.ubah ?? 0) >= 25 && Math.abs(x.net) >= 100_000) alasan.push(`harga bergerak ekstrem (${x.ubah > 0 ? '+' : ''}${x.ubah}%) bersamaan dengan aliran exchange`);
    if (alasan.length) curiga.push({ ...x, alasan });
  }
  return { akumulasi, distribusi, curiga: curiga.sort(urut) };
}

function fees({ header, rows }) {
  const ix = { nama: kolom(header, 'name'), hari: kolom(header, 'fees (24h)'), minggu: kolom(header, 'fees (7d)'), ubah: kolom(header, 'change (7d)') };
  if (ix.nama < 0 || ix.minggu < 0 || ix.ubah < 0) return [];
  return rows.map((r) => ({
    nama: String(r[ix.nama] || '').replace(/^\d+\s+/, '').trim(),
    minggu: angka(r[ix.minggu]), ubah: persen(r[ix.ubah]),
    asli: { minggu: String(r[ix.minggu] || ''), ubah: String(r[ix.ubah] || '') }
  })).filter((x) => x.nama && x.minggu != null);
}

function raises({ header, rows }) {
  const ix = { nama: kolom(header, 'name'), tgl: kolom(header, 'date'), dana: kolom(header, 'amount'), ronde: kolom(header, 'round'), bidang: kolom(header, 'category'), lead: kolom(header, 'lead') };
  if (ix.nama < 0 || ix.dana < 0) return [];
  const isi = (r, i) => (i >= 0 ? String(r[i] || '').trim() : '');
  return rows.map((r) => ({ nama: isi(r, ix.nama), tgl: isi(r, ix.tgl), dana: isi(r, ix.dana), ronde: isi(r, ix.ronde), bidang: isi(r, ix.bidang), lead: isi(r, ix.lead) })).filter((x) => x.nama);
}

const sama = (a, b) => {
  const n = (s) => String(s || '').toLowerCase().replace(/\b(protocol|network|finance|labs|token)\b/g, '').replace(/[^a-z0-9]/g, '');
  return n(a).length >= 3 && n(a) === n(b);
};

// Alpha = ada bukti onchain (ditarik dari exchange) + pendukung lain. Skor minimal 4.
function alpha(baris, { dataFees = [], dataRaises = [], minUsd = 250_000, minSkor = 4 } = {}) {
  return baris.filter((x) => x.net < 0).map((x) => {
    let skor = 0;
    const alasan = [], risiko = [], bukti = new Set(['netflow']);
    if (-x.net >= minUsd) { skor += 2; alasan.push(`Ditarik bersih dari exchange ${x.asli.net}`); }
    if (Math.abs(x.suplai ?? 0) >= 0.1) { skor += 1; alasan.push(`Setara ${x.asli.suplai} suplai`); }
    if (x.ubah != null && x.ubah >= -3 && x.ubah <= 8) { skor += 1; alasan.push(`Harga belum lari (${x.asli.harga})`); }
    const f = dataFees.find((v) => sama(v.nama, x.nama));
    if (f && f.ubah >= 10) { skor += 2; alasan.push(`Fee proyek 7 hari ${f.asli.minggu} (${f.asli.ubah})`); bukti.add('fees'); }
    const r = dataRaises.find((v) => sama(v.nama, x.nama));
    if (r) { skor += 2; alasan.push(`Pendanaan ${r.dana} ${r.ronde} (${r.tgl})`); bukti.add('raises'); }
    if (x.pusat >= 90) { skor -= 2; risiko.push(`Aliran terkumpul di sedikit alamat (${x.asli.pusat})`); }
    if (x.ubah >= 25) { skor -= 2; risiko.push(`Harga sudah naik tajam (${x.asli.harga})`); }
    return { ...x, skor, alasan, risiko, bukti: [...bukti] };
  }).filter((x) => x.skor >= minSkor && -x.net >= minUsd / 2).sort((a, b) => b.skor - a.skor || a.net - b.net);
}

const BURSA = /\b(binance|coinbase|okx|bybit|kraken|kucoin|gate(\.io)?|bitget|htx|mexc|upbit|bitfinex|crypto\.com)\b/i;

// Daftar transfer Arkham. Arah dihitung dari nama bursa di kolom asal/tujuan.
function transfer({ header, rows, link = [] }) {
  const persis = (k) => { const i = header.findIndex((h) => String(h).trim().toLowerCase() === k); return i >= 0 ? i : kolom(header, k); };
  const ix = { waktu: persis('time'), dari: persis('from'), ke: persis('to'), usd: persis('usd') };
  if (ix.dari < 0 || ix.ke < 0 || ix.usd < 0) return null;
  const list = rows.map((r, n) => ({
    dompet: (link[n] || [])[0] || '',
    waktu: ix.waktu >= 0 ? String(r[ix.waktu] || '') : '', dari: String(r[ix.dari] || ''), ke: String(r[ix.ke] || ''), usd: String(r[ix.usd] || '')
  })).filter((x) => x.dari && x.ke && angka(x.usd) != null);
  const masuk = list.filter((x) => BURSA.test(x.ke) && !BURSA.test(x.dari)).length;
  const keluar = list.filter((x) => BURSA.test(x.dari) && !BURSA.test(x.ke)).length;
  // dompet tanpa label pada transfer terbesar → diperiksa di DeBank
  const dompet = [...list].filter((x) => x.dompet).sort((a, b) => angka(b.usd) - angka(a.usd))[0]?.dompet || '';
  return { list, masuk, keluar, dompet };
}

// Isi dompet DeBank: simbol → jumlah, dibandingkan dengan catatan sebelumnya.
function isiDompet({ header, rows }) {
  const ix = { token: kolom(header, 'token'), jumlah: kolom(header, 'amount'), usd: kolom(header, 'usd value') };
  if (ix.token < 0 || ix.usd < 0) return [];
  return rows.map((r) => ({
    token: String(r[ix.token] || '').trim(), jumlah: ix.jumlah >= 0 ? String(r[ix.jumlah] || '').trim() : '', usd: String(r[ix.usd] || '').trim()
  })).filter((x) => x.token && x.usd);
}

function ubahDompet(lama, baru) {
  if (!lama) return [];
  return baru.filter((x) => x.token in lama).map((x) => {
    const a = angka(lama[x.token]), b = angka(x.jumlah);
    if (a == null || b == null || !a || Math.abs(b - a) / Math.abs(a) < 0.01) return null;
    return { token: x.token, dari: lama[x.token], jadi: x.jumlah, naik: b > a };
  }).filter(Boolean);
}

// Penjaga: komentar AI ditolak kalau memuat angka yang tidak ada di fakta.
function angkaAman(teks, fakta) {
  const ambil = (s) => (String(s).match(/\d+(?:[.,]\d+)*/g) || []).map((x) => x.replace(/,/g, '.'));
  const boleh = new Set(ambil(fakta));
  return ambil(teks).every((n) => boleh.has(n));
}

module.exports = { angka, persen, netflow, golongkan, fees, raises, transfer, isiDompet, ubahDompet, alpha, angkaAman, sama };
