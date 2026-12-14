'use strict';
/*
 * Screener koin otomatis (jalan terus selama bot hidup).
 *  Data  : API publik Binance Futures (harga, OI, funding) + CoinGecko trending
 *  Cek   : EMA 13/21/34/50/100/200, RSI14, Stokastik 5-3-3, lonjakan volume, OI 24 jam, funding
 *  Output: embed + gambar chart ke Discord. BUKAN sinyal — validasi TA sendiri.
 */
const fs = require('node:fs');
const path = require('node:path');
const { renderChart, fmt } = require('./chartpng.js');
const web = require('./web.js');

const FAPI = 'https://fapi.binance.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ───────────── Indikator ───────────── */

function ema(vals, per) {
  const out = new Array(vals.length).fill(null);
  if (vals.length < per) return out;
  const k = 2 / (per + 1);
  let e = vals.slice(0, per).reduce((a, b) => a + b, 0) / per;
  out[per - 1] = e;
  for (let i = per; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

function rsi(vals, per = 14) {
  const out = new Array(vals.length).fill(null);
  if (vals.length <= per) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= per; i++) { const d = vals[i] - vals[i - 1]; if (d >= 0) g += d; else l -= d; }
  g /= per; l /= per;
  out[per] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = per + 1; i < vals.length; i++) {
    const d = vals[i] - vals[i - 1];
    g = (g * (per - 1) + Math.max(d, 0)) / per;
    l = (l * (per - 1) + Math.max(-d, 0)) / per;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

const sma = (arr, per) => arr.map((_, i) => {
  if (i < per - 1) return null;
  let s = 0; for (let j = i - per + 1; j <= i; j++) { if (arr[j] == null) return null; s += arr[j]; }
  return s / per;
});

// Stokastik 5-3-3 (periode %K 5, smoothing %K 3, %D 3)
function stoch(c, kPer = 5, kSm = 3, dSm = 3) {
  const raw = c.map((k, i) => {
    if (i < kPer - 1) return null;
    let hh = -Infinity, ll = Infinity;
    for (let j = i - kPer + 1; j <= i; j++) { hh = Math.max(hh, c[j].h); ll = Math.min(ll, c[j].l); }
    return hh === ll ? 50 : ((k.c - ll) / (hh - ll)) * 100;
  });
  const k = sma(raw, kSm);
  return { k, d: sma(k, dSm) };
}

/* ───────────── Penilaian ───────────── */

// c = candle SUDAH TUTUP. ctx = { oiChg, funding, trending }
function analyze(c, ctx) {
  const closes = c.map((k) => k.c);
  const emas = {};
  for (const p of [13, 21, 34, 50, 100, 200]) emas[p] = ema(closes, p);
  const R = rsi(closes), S = stoch(c);
  const i = c.length - 1, last = c[i], prev = c[i - 1];
  const E = (p) => emas[p][i];
  if (E(200) == null || R[i] == null || S.d[i] == null || S.d[i - 1] == null) return null;

  const sc = { LONG: 0, SHORT: 0 }, why = { LONG: [], SHORT: [] };
  const add = (side, pts, txt) => { sc[side] += pts; if (txt) why[side].push(txt); };

  // EMA: susunan trend + posisi terhadap EMA50/200
  if (E(13) > E(21) && E(21) > E(34) && last.c > E(50)) add('LONG', 2, 'EMA 13>21>34 & di atas EMA50');
  if (E(13) < E(21) && E(21) < E(34) && last.c < E(50)) add('SHORT', 2, 'EMA 13<21<34 & di bawah EMA50');
  if (last.c > E(200)) add('LONG', 1, 'Di atas EMA200'); else add('SHORT', 1, 'Di bawah EMA200');

  // RSI
  const r = R[i];
  if (r >= 50 && r <= 68) add('LONG', 1, `RSI ${r.toFixed(0)} momentum naik`);
  if (r > 75) add('LONG', -1, `RSI ${r.toFixed(0)} jenuh beli`);
  if (r <= 50 && r >= 32) add('SHORT', 1, `RSI ${r.toFixed(0)} momentum turun`);
  if (r < 25) add('SHORT', -1, `RSI ${r.toFixed(0)} jenuh jual`);
  if (r < 30) add('LONG', 1, `RSI ${r.toFixed(0)} area jenuh jual (potensi pantul)`);
  if (r > 70) add('SHORT', 1, `RSI ${r.toFixed(0)} area jenuh beli (potensi koreksi)`);

  // Stokastik 5-3-3: persilangan K terhadap D
  const k0 = S.k[i], d0 = S.d[i], k1 = S.k[i - 1], d1 = S.d[i - 1];
  if (k1 <= d1 && k0 > d0 && k0 < 80) add('LONG', 1, `Stoch cross naik (K ${k0.toFixed(0)})`);
  if (k1 >= d1 && k0 < d0 && k0 > 20) add('SHORT', 1, `Stoch cross turun (K ${k0.toFixed(0)})`);

  // Lonjakan volume dibanding rata-rata 20 candle sebelumnya
  const avg = c.slice(i - 20, i).reduce((a, b) => a + b.v, 0) / 20;
  const vr = avg > 0 ? last.v / avg : 0;
  const side = last.c >= last.o ? 'LONG' : 'SHORT';
  if (vr >= 2) add(side, 2, `Volume ${vr.toFixed(1)}x rata-rata`);
  else if (vr >= 1.5) add(side, 1, `Volume ${vr.toFixed(1)}x rata-rata`);

  // Open Interest 24 jam: naik >=10% bagus; turun >=10% kurang bagus (tidak otomatis jelek)
  if (ctx.oiChg != null) {
    if (ctx.oiChg >= 10) { add('LONG', 2, `OI 24j +${ctx.oiChg.toFixed(1)}%`); add('SHORT', 2, `OI 24j +${ctx.oiChg.toFixed(1)}%`); }
    else if (ctx.oiChg <= -10) { add('LONG', -0.5, null); add('SHORT', -0.5, null); }
  }

  // Funding: terlalu ramai di satu sisi = risiko
  if (ctx.funding != null) {
    const f = ctx.funding * 100;
    if (f > 0.05) { add('LONG', -1, `Funding ${f.toFixed(3)}% (long terlalu ramai)`); add('SHORT', 1, `Funding ${f.toFixed(3)}% (long ramai)`); }
    if (f < -0.02) { add('LONG', 1, `Funding ${f.toFixed(3)}% (short ramai, potensi squeeze)`); add('SHORT', -1, `Funding ${f.toFixed(3)}% (short terlalu ramai)`); }
  }

  const dir = sc.LONG >= sc.SHORT ? 'LONG' : 'SHORT';
  if (ctx.trending && sc[dir] >= 3) add(dir, 1, 'Trending di CoinGecko');
  return {
    dir, score: sc[dir], other: sc[dir === 'LONG' ? 'SHORT' : 'LONG'], why: why[dir],
    rsi: r, stochK: k0, volRatio: vr, emas, price: last.c, openTime: last.t
  };
}

/* ───────────── Data Binance ───────────── */

async function getJson(url, tries = 3) {
  let err;
  for (let a = 0; a < tries; a++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 429 || res.status === 418) { await sleep(5000 * (a + 1)); err = new Error('Kena rate limit Binance'); continue; }
      if (res.status === 451 || res.status === 403) throw new Error(`Binance menolak akses dari lokasi/jaringan ini (HTTP ${res.status}). Coba matikan/nyalakan VPN.`);
      if (!res.ok) throw new Error(`HTTP ${res.status} dari ${new URL(url).pathname}`);
      return await res.json();
    } catch (e) { err = e; if (/menolak akses/.test(e.message)) throw e; await sleep(800); }
  }
  throw err;
}

const toCandles = (rows) => rows.map((r) => ({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], close: r[6] }));
const STABLE = /^(USDC|FDUSD|TUSD|USDP|BUSD|DAI|EUR|AEUR|USDE)USDT$/;
const BAD = /(UP|DOWN|BULL|BEAR)USDT$/;

async function pool(items, n, fn) {
  const out = []; let idx = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (idx < items.length) { const it = items[idx++]; out.push(await fn(it).catch((e) => ({ error: e, item: it }))); }
  }));
  return out;
}

async function trendingSet() {
  try {
    const res = await fetch('https://api.coingecko.com/api/v3/search/trending', { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return new Set();
    const j = await res.json();
    return new Set((j.coins || []).map((x) => String(x.item?.symbol || '').toUpperCase()));
  } catch { return new Set(); }
}

/* ───────────── Mesin utama ───────────── */

function create(opts) {
  const env = opts.env || {};
  const num = (v, d) => (Number.isFinite(+v) && String(v).trim() !== '' ? +v : d);
  const CFG = {
    tfs: String(env.SCREENER_TF || '4h').split(',').map((x) => x.trim()).filter(Boolean),
    everyMs: num(env.SCREENER_EVERY_MIN, 10) * 60_000,
    minScore: num(env.SCREENER_MIN_SCORE, 6),
    minVol: num(env.SCREENER_MIN_VOL_USDT, 30_000_000),
    maxPerCycle: num(env.SCREENER_MAX_POST, 3),
    maxSymbols: num(env.SCREENER_MAX_SYMBOLS, 40),
    shotY: num(env.SCREENER_SHOT_Y, 0),
    shotH: num(env.SCREENER_SHOT_H, 1500),
    geminiFilter: String(env.GEMINI_FILTER || 'false').toLowerCase() === 'true'
  };
  const STATE = path.join(opts.dataDir, 'screener.json');
  let state = { enabled: true, posted: {} };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE, 'utf8')) }; } catch { /* baru */ }
  const save = () => { fs.mkdirSync(opts.dataDir, { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(state)); };

  const brain = opts.brain || { active: false };
  const stat = { skipped: [], running: false, lastRun: 0, lastScan: 0, lastErr: '', cycles: 0, posted: 0, lastTop: [] };

  async function scanOnce({ post = true } = {}) {
    const tick = await getJson(`${FAPI}/fapi/v1/ticker/24hr`);
    const prem = await getJson(`${FAPI}/fapi/v1/premiumIndex`);
    const funding = new Map(prem.map((p) => [p.symbol, +p.lastFundingRate]));
    const trend = await trendingSet();

    const pool1 = tick.filter((t) => t.symbol.endsWith('USDT') && !t.symbol.includes('_') && !STABLE.test(t.symbol) && !BAD.test(t.symbol) && +t.quoteVolume >= CFG.minVol);
    const byMove = [...pool1].sort((a, b) => Math.abs(+b.priceChangePercent) - Math.abs(+a.priceChangePercent)).slice(0, Math.ceil(CFG.maxSymbols * 0.6));
    const byVol = [...pool1].sort((a, b) => +b.quoteVolume - +a.quoteVolume).slice(0, CFG.maxSymbols);
    const picks = [...new Map([...byMove, ...byVol].map((t) => [t.symbol, t])).values()].slice(0, CFG.maxSymbols);

    const found = [];
    for (const tf of CFG.tfs) {
      const res = await pool(picks, 4, async (t) => {
        const sym = t.symbol;
        const [kl, oi] = await Promise.all([
          getJson(`${FAPI}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=260`),
          getJson(`${FAPI}/futures/data/openInterestHist?symbol=${sym}&period=1h&limit=25`).catch(() => [])
        ]);
        let c = toCandles(kl);
        c = c.filter((k) => k.close < Date.now()); // buang candle yang belum tutup
        if (c.length < 220) return null;
        const oiChg = oi.length >= 2 && +oi[0].sumOpenInterestValue > 0
          ? ((+oi[oi.length - 1].sumOpenInterestValue - +oi[0].sumOpenInterestValue) / +oi[0].sumOpenInterestValue) * 100 : null;
        const base = sym.replace(/USDT$/, '').replace(/^1000/, '');
        const a = analyze(c, { oiChg, funding: funding.get(sym) ?? null, trending: trend.has(base) });
        if (!a) return null;
        return { sym, tf, candles: c, a, oiChg, funding: funding.get(sym), chg24: +t.priceChangePercent, vol24: +t.quoteVolume };
      });
      for (const r of res) if (r && !r.error) found.push(r);
    }
    stat.lastScan = Date.now();
    found.sort((x, y) => y.a.score - x.a.score);
    stat.lastTop = found.slice(0, 5).map((f) => `${f.sym} ${f.tf} ${f.a.dir} ${f.a.score.toFixed(1)}`);
    if (!post) return { scanned: found.length, top: found.slice(0, 5) };

    let sent = 0;
    for (const f of found) {
      if (sent >= CFG.maxPerCycle) break;
      if (f.a.score < CFG.minScore || f.a.score - f.a.other < 2) continue;
      const key = `${f.sym}|${f.tf}|${f.a.dir}`;
      if (state.posted[key] === f.a.openTime) continue; // sudah dikirim untuk candle ini
      state.posted[key] = f.a.openTime;
      let ai = null;
      if (brain.active) {
        try { ai = await brain.nilai(factsOf(f)); } catch (e) { stat.lastErr = `Gemini: ${e.message}`; }
        if (ai && ai.verdict === 'SKIP' && CFG.geminiFilter) {
          stat.skipped.unshift(`${f.sym} ${f.a.dir}: ${ai.alasan}`.slice(0, 160)); stat.skipped.length = Math.min(stat.skipped.length, 5);
          continue;
        }
      }
      try { await opts.send(await buildMessage(f, ai)); sent++; stat.posted++; }
      catch (e) { delete state.posted[key]; stat.lastErr = `Kirim gagal: ${e.message}`; }
    }
    const cut = Date.now() - 3 * 86_400_000; // rapikan catatan lama
    for (const k of Object.keys(state.posted)) if (state.posted[k] < cut) delete state.posted[k];
    save();
    return { scanned: found.length, sent, top: found.slice(0, 5) };
  }

  // Ringkasan fakta untuk Gemini (tanpa candle mentah)
  function factsOf(f) {
    const { a } = f;
    return {
      koin: f.sym, timeframe: f.tf, arah_kandidat: a.dir, skor: +a.score.toFixed(1), harga: a.price,
      perubahan_24j_persen: +f.chg24.toFixed(2), volume_24j_usdt: Math.round(f.vol24),
      rsi14: +a.rsi.toFixed(1), stoch_k: +a.stochK.toFixed(1), volume_vs_rata2: +a.volRatio.toFixed(2),
      oi_24j_persen: f.oiChg == null ? null : +f.oiChg.toFixed(1), funding_persen: f.funding == null ? null : +(f.funding * 100).toFixed(4),
      jarak_ke_ema50_persen: +(((a.price - a.emas[50][f.candles.length - 1]) / a.emas[50][f.candles.length - 1]) * 100).toFixed(2),
      jarak_ke_ema200_persen: +(((a.price - a.emas[200][f.candles.length - 1]) / a.emas[200][f.candles.length - 1]) * 100).toFixed(2),
      alasan_sistem: a.why
    };
  }

  async function buildMessage(f, ai) {
    const { a } = f;
    const long = a.dir === 'LONG';
    const lines = [
      `**Arah kandidat:** ${long ? '🟢 LONG' : '🔴 SHORT'}  •  **Skor:** ${a.score.toFixed(1)}`,
      `**Harga:** ${fmt(a.price)}  •  24j: ${f.chg24 >= 0 ? '+' : ''}${f.chg24.toFixed(2)}%`,
      `**RSI:** ${a.rsi.toFixed(0)}  •  **Stoch K:** ${a.stochK.toFixed(0)}  •  **Vol:** ${a.volRatio.toFixed(1)}x`,
      `**OI 24j:** ${f.oiChg == null ? 'n/a' : (f.oiChg >= 0 ? '+' : '') + f.oiChg.toFixed(1) + '%'}  •  **Funding:** ${f.funding == null ? 'n/a' : (f.funding * 100).toFixed(3) + '%'}`,
      '', '**Alasan:**', ...a.why.map((w) => `• ${w}`),
      ...(ai ? ['', `**🧠 Gemini: ${ai.verdict === 'PANTAU' ? '✅ PANTAU' : '⚠️ SKIP'}**`, ai.alasan, ai.risiko ? `_Risiko: ${ai.risiko}_` : ''] : []),
      '', '-# Bukan sinyal. Ini alat bantu cari kandidat; validasi TA, SNR/SND, dan manajemen risiko sendiri.'
    ];
    const base = f.sym.replace(/USDT$/, '').replace(/^1000/, '');
    const embeds = [{
      title: `${f.sym} • ${f.tf.toUpperCase()} • ${long ? 'LONG' : 'SHORT'} kandidat`,
      url: `https://www.coinglass.com/currencies/${base}`,
      description: lines.join('\n').slice(0, 4000),
      color: long ? 0x26a69a : 0xef5350
    }];
    const files = [];
    try { // gambar utama: screenshot CoinGlass lewat browser aplikasi
      const shot = await web.foto(`https://www.coinglass.com/currencies/${base}`, { y: CFG.shotY, h: CFG.shotH });
      files.push({ attachment: shot, name: 'coinglass.png' });
      embeds[0].image = { url: 'attachment://coinglass.png' };
    } catch (e) { // cadangan: chart buatan sendiri supaya pesan tetap ada gambarnya
      stat.lastErr = `CoinGlass: ${e.message}`;
      files.push({ attachment: renderChart({ symbol: f.sym, tf: f.tf, candles: f.candles, emas: a.emas, label: `${a.dir} SKOR ${a.score.toFixed(1)}` }), name: 'chart.png' });
      embeds[0].image = { url: 'attachment://chart.png' };
    }
    return { embeds, files, allowedMentions: { parse: [] } };
  }

  async function loop() {
    stat.running = true;
    let fails = 0;
    for (;;) {
      if (state.enabled) {
        try { await scanOnce(); stat.cycles++; stat.lastRun = Date.now(); stat.lastErr = ''; fails = 0; }
        catch (e) { fails++; stat.lastErr = e.message; console.error('Screener error:', e.message); }
      }
      await sleep(Math.min(CFG.everyMs * (1 + Math.min(fails, 5)), 60 * 60_000));
    }
  }

  return {
    cfg: CFG,
    start() { if (!stat.running) loop(); },
    scanOnce,
    isOn: () => state.enabled,
    setOn(v) { state.enabled = Boolean(v); save(); },
    status: () => ({ on: state.enabled, ...stat, cfg: CFG })
  };
}

module.exports = { create, analyze, ema, rsi, stoch };
