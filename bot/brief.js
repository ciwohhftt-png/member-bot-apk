'use strict';
/*
 * Ringkasan Pasar: satu pesan Discord yang jelas dan bisa dipakai, dibuat dari DATA (API gratis, tanpa browser/foto)
 * dan banyak sumber berita. Alurnya:
 *   1. ambil data dari beberapa sumber sekaligus (yang gagal dilewati, dilaporkan jujur di footer)
 *   2. cek silang yang bisa dicek mesin (harga BTC/ETH di dua sumber, berita yang dimuat >1 media)
 *   3. Gemini menulis ringkasan bahasa awam dari data itu SAJA; setiap angka harus ada di data (kalau tidak, ditolak)
 *   4. kalau Gemini mati/salah angka, kirim versi cadangan tanpa AI (isi tetap dari data), jadi pesan selalu keluar
 * Env: BRIEF_CHANNEL_ID (wajib untuk kiriman otomatis), BRIEF_JAM (jam WIB, default "7,19"), GEMINI_API_KEY (opsional).
 */
const fs = require('node:fs');
const path = require('node:path');
const { cekAngka } = require('./saluran.js');

const WIB = 7 * 3_600_000;
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const wibObj = (ms) => new Date(ms + WIB);
const tgl = (ms) => { const d = wibObj(ms); return `${d.getUTCDate()} ${BULAN[d.getUTCMonth()]}, ${String(d.getUTCHours()).padStart(2, '0')}.${String(d.getUTCMinutes()).padStart(2, '0')} WIB`; };

// format angka: sama persis dipakai di data dan di pagar angka
const ribu = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function usd(n) {
  n = Number(n);
  if (!Number.isFinite(n)) return '?';
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  if (a >= 1e12) return `${s}$${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${s}$${ribu(a)}`;
  if (a >= 1) return `${s}$${a.toFixed(2)}`;
  return `${s}$${a.toPrecision(3)}`;
}
const pct = (n) => (Number.isFinite(Number(n)) ? `${n >= 0 ? '+' : ''}${Number(n).toFixed(1)}%` : '?');
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1).trimEnd()}…` : String(s));
const bukanCrypto = /tokenized|xstock|ondo |\bstock\b|\bgold\b|wrapped|staked|bridged|\busd|usd\b|\beur|stable/i;

/* ───────── berita: kelompokkan judul yang sama dari media berbeda ───────── */
const STOP = new Set(['with', 'from', 'that', 'this', 'will', 'after', 'about', 'into', 'over', 'amid', 'says', 'could', 'what', 'have', 'their', 'than', 'more', 'crypto', 'cryptocurrency']);
const kata = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9$ ]+/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)));
function jaccard(a, b) { let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n || 1); }
function kelompokBerita(items, now) {
  const baru = items.filter((x) => now - x.time <= 24 * 3_600_000 && now - x.time >= -15 * 60_000).sort((a, b) => b.time - a.time);
  const grup = [];
  for (const it of baru) {
    const k = kata(it.title);
    const g = grup.find((x) => jaccard(x.k, k) >= 0.4);
    if (g) { if (!g.media.includes(it.source)) g.media.push(it.source); g.t = Math.max(g.t, it.time); }
    else grup.push({ k, judul: it.title, media: [it.source], t: it.time, ringkas: it.summary || '' });
  }
  return grup.sort((a, b) => b.media.length - a.media.length || b.t - a.t).slice(0, 8);
}

function create({ env = {}, dataDir, send, news = async () => [], peringatan = null, fetchApi = (...a) => fetch(...a), now = () => Date.now() }) {
  const FILE = path.join(dataDir || '.', 'brief.json');
  let state = { terakhir: '' };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* baru */ }
  const save = () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(state)); } catch { /* tidak fatal */ } };
  const kunci = String(env.GEMINI_API_KEY || '').split(/[\s,;]+/).map((k) => k.replace(/^["']|["']$/g, '')).filter(Boolean);
  const model = String(env.BRIEF_MODEL || env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const jam = String(env.BRIEF_JAM || '7,19').split(/[\s,;]+/).map(Number).filter((h) => Number.isInteger(h) && h >= 0 && h <= 23);
  const channelId = String(env.BRIEF_CHANNEL_ID || '').trim();

  const json = async (url, ms = 20_000) => {
    const r = await fetchApi(url, { headers: { accept: 'application/json', 'user-agent': 'ApotheosisBot/1.0' }, signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };

  /* ───────── 1. kumpulkan data ───────── */
  async function kumpulkan() {
    const tugas = {
      CoinPaprika: async () => {
        const [g, t] = await Promise.all([json('https://api.coinpaprika.com/v1/global'), json('https://api.coinpaprika.com/v1/tickers', 60_000)]);
        const q = (x) => x.quotes?.USD || {};
        const pilih = (sym) => t.find((x) => x.symbol === sym && x.rank <= 5);
        const layak = t.filter((x) => x.rank > 0 && x.rank <= 400 && q(x).volume_24h >= 5e6 && q(x).market_cap >= 5e7 && !bukanCrypto.test(`${x.name} ${x.symbol}`));
        const g24 = (x) => Number(q(x).percent_change_24h) || 0;
        const urut = [...layak].sort((a, b) => g24(b) - g24(a));
        const baris = (x) => `${x.symbol} (${x.name}) ${pct(g24(x))} 24j, harga ${usd(q(x).price)}, volume ${usd(q(x).volume_24h)}, ranking #${x.rank}`;
        const btc = pilih('BTC'), eth = pilih('ETH');
        return {
          global: `Total kapitalisasi pasar crypto ${usd(g.market_cap_usd)} (24j ${pct(g.market_cap_change_24h)}), dominasi BTC ${Number(g.bitcoin_dominance_percentage).toFixed(1)}%`,
          harga: { BTC: btc && { p: q(btc).price, d: g24(btc), w: Number(q(btc).percent_change_7d) }, ETH: eth && { p: q(eth).price, d: g24(eth), w: Number(q(eth).percent_change_7d) } },
          naik: urut.slice(0, 5).map(baris), turun: urut.slice(-5).reverse().map(baris)
        };
      },
      CoinGecko: async () => {
        const [h, tr] = await Promise.all([
          json('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true'),
          json('https://api.coingecko.com/api/v3/search/trending').catch(() => null)
        ]);
        return { BTC: h.bitcoin?.usd, ETH: h.ethereum?.usd, trending: (tr?.coins || []).slice(0, 7).map((c) => `${c.item?.symbol} (${c.item?.name}, ranking #${c.item?.market_cap_rank ?? '?'})`) };
      },
      'Fear & Greed': async () => {
        const d = (await json('https://api.alternative.me/fng/?limit=2')).data || [];
        return { kini: d[0], kemarin: d[1] };
      },
      'DefiLlama stablecoin': async () => {
        const a = (await json('https://stablecoins.llama.fi/stablecoins?includePrices=false', 40_000)).peggedAssets || [];
        const s = (k) => a.reduce((n, x) => n + (Number(x[k]?.peggedUSD) || 0), 0);
        const kini = s('circulating'), minggu = s('circulatingPrevWeek'), bulan = s('circulatingPrevMonth');
        if (!kini) throw new Error('data kosong');
        return { kini, w: minggu ? (kini / minggu - 1) * 100 : NaN, m: bulan ? (kini / bulan - 1) * 100 : NaN };
      },
      'DefiLlama fee': async () => {
        const p = ((await json('https://api.llama.fi/overview/fees?excludeTotalDataChart=true&excludeTotalDataChartBreakdown=true', 40_000)).protocols || []).filter((x) => Number(x.total24h) > 0);
        const baris = (x) => `${x.displayName || x.name} (${x.category || '?'}) fee 24j ${usd(x.total24h)}, 7 hari ${pct(x.change_7d)}`;
        return { besar: [...p].sort((a, b) => b.total24h - a.total24h).slice(0, 4).map(baris), naik: p.filter((x) => x.total24h >= 5e5 && Number.isFinite(Number(x.change_7d))).sort((a, b) => b.change_7d - a.change_7d).slice(0, 4).map(baris) };
      },
      Bybit: async () => {
        const l = ((await json('https://api.bybit.com/v5/market/tickers?category=linear')).result?.list || []).filter((x) => /USDT$/.test(x.symbol) && Number(x.turnover24h) >= 5e7 && x.fundingRate !== '');
        const fr = (x) => Number(x.fundingRate) * 100;
        const baris = (x) => `${x.symbol.replace(/USDT$/, '')} funding ${fr(x) >= 0 ? '+' : ''}${fr(x).toFixed(3)}% per periode, open interest ${usd(x.openInterestValue)}, harga 24j ${pct(Number(x.price24hPcnt) * 100)}`;
        const u = [...l].sort((a, b) => fr(b) - fr(a));
        if (!u.length) throw new Error('data kosong');
        return { panas: u.slice(0, 3).map(baris), dingin: u.slice(-3).reverse().map(baris) };
      },
      Berita: async () => kelompokBerita(await news(), now())
    };
    const nama = Object.keys(tugas);
    const hasil = await Promise.allSettled(nama.map((n) => tugas[n]()));
    const ok = {}, gagal = [];
    hasil.forEach((r, i) => { if (r.status === 'fulfilled') ok[nama[i]] = r.value; else gagal.push(`${nama[i]} (${String(r.reason?.message || r.reason).slice(0, 40)})`); });
    return { ok, gagal };
  }

  /* ───────── 2. susun bahan (teks) + angka kunci ───────── */
  function susun({ ok }) {
    const b = [], kunciBaris = [], silang = [];
    const cp = ok.CoinPaprika, cg = ok.CoinGecko, fg = ok['Fear & Greed'], st = ok['DefiLlama stablecoin'], fee = ok['DefiLlama fee'], by = ok.Bybit, br = ok.Berita;
    if (cp) {
      b.push(`[PASAR - CoinPaprika] ${cp.global}`);
      kunciBaris.push(cp.global.replace(/^Total kapitalisasi pasar crypto /, 'Total market cap: '));
      for (const s of ['BTC', 'ETH']) {
        const h = cp.harga[s];
        if (!h) continue;
        let teks = `[HARGA ${s} - CoinPaprika] ${usd(h.p)} (24j ${pct(h.d)}, 7 hari ${pct(h.w)})`;
        const g2 = cg?.[s];
        if (g2) {
          const selisih = Math.abs(g2 / h.p - 1) * 100;
          teks += ` | CoinGecko ${usd(g2)} | selisih antar sumber ${selisih.toFixed(1)}%${selisih > 2 ? ' (BEDA JAUH: sebut ketidakcocokan, jangan pilih salah satu)' : ' (cocok)'}`;
          silang.push(`${s} ${selisih > 2 ? 'beda' : 'cocok'} di 2 sumber`);
        }
        b.push(teks);
        kunciBaris.push(`${s}: ${usd(h.p)} (24j ${pct(h.d)}, 7 hari ${pct(h.w)})`);
      }
      b.push(`[KOIN NAIK PALING TINGGI 24J - CoinPaprika, ranking <=400, volume >=$5.0M]\n${cp.naik.map((x) => `- ${x}`).join('\n')}`);
      b.push(`[KOIN TURUN PALING DALAM 24J - CoinPaprika]\n${cp.turun.map((x) => `- ${x}`).join('\n')}`);
    }
    if (fg?.kini) {
      b.push(`[SENTIMEN - alternative.me] Fear & Greed ${fg.kini.value} (${fg.kini.value_classification})${fg.kemarin ? `, kemarin ${fg.kemarin.value} (${fg.kemarin.value_classification})` : ''}`);
      kunciBaris.push(`Fear & Greed: ${fg.kini.value} (${fg.kini.value_classification})`);
    }
    if (st) {
      b.push(`[STABLECOIN - DefiLlama] total suplai ${usd(st.kini)}, 7 hari ${pct(st.w)}, 30 hari ${pct(st.m)} (suplai naik = dana siap masuk pasar)`);
      kunciBaris.push(`Suplai stablecoin: ${usd(st.kini)} (7 hari ${pct(st.w)})`);
    }
    if (by) {
      b.push(`[DERIVATIF - Bybit] funding tertinggi (long ramai, rawan koreksi):\n${by.panas.map((x) => `- ${x}`).join('\n')}\nfunding terendah/negatif (short ramai, rawan short squeeze):\n${by.dingin.map((x) => `- ${x}`).join('\n')}`);
    }
    if (fee) b.push(`[FEE PROTOKOL - DefiLlama] terbesar 24j:\n${fee.besar.map((x) => `- ${x}`).join('\n')}\nnaik tercepat 7 hari:\n${fee.naik.map((x) => `- ${x}`).join('\n')}`);
    if (cg?.trending?.length) b.push(`[TRENDING - CoinGecko] ${cg.trending.join('; ')}`);
    if (br?.length) {
      b.push(`[BERITA 24J TERAKHIR, dikelompokkan per kejadian]\n${br.map((g) => `- "${cut(g.judul, 140)}" | diberitakan ${g.media.length} media: ${g.media.join(', ')} | ${Math.max(0, Math.round((now() - g.t) / 3_600_000))} jam lalu${g.ringkas ? ` | ringkasan: ${cut(g.ringkas, 200)}` : ''}`).join('\n')}`);
      const banyak = br.filter((g) => g.media.length >= 2).length;
      silang.push(`${banyak} berita dimuat >=2 media`);
    }
    return { bahan: b.join('\n\n'), kunciBaris, silang };
  }

  /* ───────── 3. Gemini menulis, kode menjaga angka ───────── */
  const SISTEM = `Kamu analis crypto yang menulis ringkasan pasar untuk member Discord pemula-menengah, dalam bahasa Indonesia santai dan jelas.
Aturan keras:
- Pakai HANYA isi BAHAN. Jangan menambah fakta, angka, atau nama dari ingatanmu. Angka yang tidak ada di BAHAN akan ditolak sistem. Tulis angka PERSIS seperti di BAHAN (titik untuk desimal, B/M/K, tanda $ dan %), jangan menerjemahkan jadi juta/miliar.
- Jangan menyuruh beli/jual, jangan beri target harga. Bedakan fakta (dari data) dan dugaan (tandai "kemungkinan").
- Istilah teknis (funding, open interest, Fear & Greed, stablecoin) jelaskan dengan 1 kalimat pendek, sekali saja. Setiap angka beri pembanding (kemarin/7 hari/sejenis).
- Kalau dua sumber berbeda, tulis bedanya. Berita yang cuma 1 media tandai "baru 1 media, belum terkonfirmasi". Jangan hype, jangan clickbait.
- Koin kecil yang naik/turun tajam: sebut risiko manipulasi dan likuiditas tipis, jangan dipromosikan.
Jawab HANYA JSON:
{"intinya":"2-3 kalimat: kondisi pasar sekarang dan kenapa begitu",
 "suasana":"risk-on / risk-off / campuran + alasan 1 kalimat dari data",
 "sorotan":[{"judul":"singkat","kejadian":"apa yang terjadi + angkanya","artinya":"maknanya untuk trader, bahasa awam","pantau":"apa yang bisa dicek/dipantau berikutnya","sumber":["nama sumber dari BAHAN"]}],  // 3 sampai 4 item, paling penting dulu
 "berita":[{"judul":"ringkas dalam bahasa Indonesia","kenapa":"kenapa penting untuk pasar","media":2}],  // 0 sampai 3 item, hanya dari BERITA
 "risiko":"1-2 kalimat: hal yang bisa membuat gambaran ini salah"}`;

  async function gemini(bahan, perbaikan = '') {
    if (!kunci.length) throw new Error('tidak ada kunci Gemini');
    let err;
    for (let i = 0; i < kunci.length * 2; i++) {
      const k = kunci[i % kunci.length];
      const res = await fetchApi(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': k },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: SISTEM }] }, contents: [{ role: 'user', parts: [{ text: `Sekarang ${tgl(now())}.\nBAHAN:\n${bahan}${perbaikan ? `\n\nPERBAIKI: ${perbaikan}` : ''}` }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 4000 } }),
        signal: AbortSignal.timeout(90_000)
      });
      if (res.ok) {
        const j = await res.json();
        const t = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
        return JSON.parse(t.replace(/^```(json)?|```$/g, '').trim());
      }
      err = `Gemini HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) break;
    }
    throw new Error(err || 'Gemini gagal');
  }
  const teksAi = (a) => [a.intinya, a.suasana, a.risiko, ...(a.sorotan || []).flatMap((s) => [s.judul, s.kejadian, s.artinya, s.pantau]), ...(a.berita || []).flatMap((x) => [x.judul, x.kenapa])].filter(Boolean).join('\n');
  function valid(a) {
    return a && typeof a.intinya === 'string' && a.intinya.length > 30 && typeof a.suasana === 'string' && Array.isArray(a.sorotan) && a.sorotan.length >= 2
      && a.sorotan.every((s) => s && s.kejadian && s.artinya && s.pantau) && typeof a.risiko === 'string' && a.risiko.length > 10;
  }
  async function tulisAi(bahan) {
    let perbaikan = '';
    for (let coba = 0; coba < 2; coba++) {
      const a = await gemini(bahan, perbaikan);
      if (!valid(a)) { perbaikan = 'format JSON tidak lengkap; isi semua kolom (intinya, suasana, 3-4 sorotan lengkap, risiko).'; continue; }
      const salah = cekAngka(teksAi(a), bahan);
      if (!salah.length) return a;
      perbaikan = `angka ini tidak ada di BAHAN: ${salah.join(', ')}. Hapus atau ganti dengan angka yang ada di BAHAN.`;
    }
    throw new Error(`Gemini dua kali salah: ${perbaikan.slice(0, 120)}`);
  }

  // Versi cadangan: tanpa AI, isinya tetap dari data
  function tulisCadangan({ ok }) {
    const cp = ok.CoinPaprika, fg = ok['Fear & Greed'], st = ok['DefiLlama stablecoin'], by = ok.Bybit, br = ok.Berita;
    const sorotan = [];
    if (cp) sorotan.push({ judul: 'Koin yang bergerak paling tajam', kejadian: `Naik: ${cp.naik.slice(0, 3).join('; ')}.`, artinya: 'Gerakan tajam di koin kecil sering didorong sedikit uang dan bisa berbalik cepat. Cek likuiditas dulu.', pantau: 'Volume 24 jam dan apakah kenaikannya bertahan sampai besok.' });
    if (by) sorotan.push({ judul: 'Funding rate ekstrem (derivatif)', kejadian: `Funding tertinggi: ${by.panas.slice(0, 2).join('; ')}.`, artinya: 'Funding tinggi berarti banyak trader long membayar short: pasar ramai di satu sisi, rawan koreksi tiba-tiba.', pantau: 'Apakah funding turun normal atau harga ikut turun.' });
    if (st) sorotan.push({ judul: 'Suplai stablecoin', kejadian: `Total ${usd(st.kini)}, 7 hari ${pct(st.w)}, 30 hari ${pct(st.m)}.`, artinya: 'Suplai stablecoin naik berarti ada dana yang siap masuk ke pasar; turun berarti dana keluar.', pantau: 'Arah suplai 7 hari ke depan.' });
    return {
      intinya: `${cp ? cp.global : 'Data pasar belum lengkap'}.${fg?.kini ? ` Fear & Greed ${fg.kini.value} (${fg.kini.value_classification}).` : ''}`,
      suasana: 'Ringkasan otomatis tanpa AI: angka di bawah langsung dari sumbernya, tanpa tafsiran.',
      sorotan: sorotan.length >= 2 ? sorotan : [...sorotan, { judul: 'Data terbatas', kejadian: 'Sebagian sumber data gagal dibaca.', artinya: 'Gambaran pasar kali ini kurang lengkap.', pantau: 'Ringkasan berikutnya.' }],
      berita: (br || []).slice(0, 3).map((g) => ({ judul: cut(g.judul, 150), kenapa: `${g.media.length >= 2 ? 'Dimuat' : 'Baru dimuat'} ${g.media.length} media (${g.media.join(', ')}).`, media: g.media.length })),
      risiko: 'Ini ringkasan mesin tanpa analisa. Cek sumber sebelum mengambil keputusan.'
    };
  }

  /* ───────── 4. tampilan Discord ───────── */
  function embed(a, { kunciBaris, silang }, { ok, gagal }, { ai }) {
    const fields = [];
    if (kunciBaris.length) fields.push({ name: '📌 Angka kunci', value: `\`\`\`\n${kunciBaris.join('\n')}\n\`\`\``.slice(0, 1024) });
    for (const s of a.sorotan.slice(0, 4)) {
      fields.push({ name: `🔹 ${cut(s.judul || 'Sorotan', 240)}`, value: cut(`${s.kejadian}\n**Artinya:** ${s.artinya}\n**Pantau:** ${s.pantau}${Array.isArray(s.sumber) && s.sumber.length ? `\n*Sumber: ${s.sumber.join(', ')}*` : ''}`, 1024) });
    }
    if (a.berita?.length) fields.push({ name: '📰 Berita yang perlu diketahui', value: cut(a.berita.slice(0, 3).map((x) => `• **${x.judul}** — ${x.kenapa}${Number(x.media) >= 2 ? ` *(${x.media} media)*` : ' *(baru 1 media)*'}`).join('\n'), 1024) });
    fields.push({ name: '⚠️ Yang bisa bikin gambaran ini salah', value: cut(a.risiko, 1024) });
    const sumberOk = Object.keys(ok).filter((x) => x !== 'Berita');
    const media = ok.Berita ? [...new Set(ok.Berita.flatMap((g) => g.media))].length : 0;
    const foot = `Data: ${[...sumberOk, media ? `${media} media berita` : null].filter(Boolean).join(', ')}${gagal.length ? ` • tidak terbaca: ${gagal.map((x) => x.split(' (')[0]).join(', ')}` : ''}${silang.length ? ` • dicek silang: ${silang.join('; ')}` : ''}${ai ? '' : ' • tanpa AI'} • bukan saran finansial`;
    return { title: `📊 Ringkasan Pasar — ${tgl(now())}`, description: cut(`🎯 **Intinya**\n${a.intinya}\n\n🌡️ **Suasana:** ${a.suasana}`, 2000), color: 0x2ecc71, fields, footer: { text: cut(foot, 2000) } };
  }

  /* ───────── dipakai dari luar ───────── */
  async function bangun() {
    const data = await kumpulkan();
    const nOk = Object.keys(data.ok).length;
    if (nOk < 3 || !(data.ok.CoinPaprika || data.ok.CoinGecko)) throw new Error(`data terlalu sedikit (${nOk} sumber terbaca; gagal: ${data.gagal.join(', ') || '-'})`);
    const s = susun(data);
    let a, ai = true, catatan = '';
    try { a = await tulisAi(s.bahan); } catch (e) { ai = false; catatan = e.message; a = tulisCadangan(data); }
    return { embed: embed(a, s, data, { ai }), ai, catatan, sumber: Object.keys(data.ok), gagal: data.gagal };
  }
  async function kirim(tujuan) {
    const r = await bangun();
    const payload = { embeds: [r.embed], allowedMentions: { parse: [] } };
    await (tujuan ? tujuan(payload) : send(payload));
    return r;
  }
  let timer = null, jalan = false;
  async function cek() {
    if (jalan || !channelId || !jam.length) return;
    const d = wibObj(now()), kunciJam = `${d.toISOString().slice(0, 10)}-${d.getUTCHours()}`;
    if (!jam.includes(d.getUTCHours()) || state.terakhir === kunciJam) return;
    jalan = true;
    try {
      state.terakhir = kunciJam; save(); // tandai dulu: gagal pun tidak diulang tiap menit
      const r = await kirim();
      if (!r.ai && peringatan) await Promise.resolve(peringatan(`ℹ️ Ringkasan pasar terkirim tanpa AI: ${r.catatan}`)).catch(() => {});
    } catch (e) {
      console.error('Ringkasan pasar:', e.message);
      if (peringatan) await Promise.resolve(peringatan(`⚠️ Ringkasan pasar gagal: ${e.message}`)).catch(() => {});
    } finally { jalan = false; }
  }
  return {
    cfg: { channelId, jam, model },
    bangun, kirim, cek,
    start() { if (!timer) timer = setInterval(() => cek().catch((e) => console.error('Ringkasan pasar:', e.message)), 60_000); },
    status: () => ({ channel: channelId, jam, terakhir: state.terakhir, adaKunci: kunci.length > 0 })
  };
}

module.exports = { create, kelompokBerita, usd, pct };
