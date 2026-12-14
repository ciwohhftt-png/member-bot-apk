'use strict';
/*
 * "Otak" Gemini: memberi penilaian PANTAU / SKIP untuk kandidat screener.
 * Aturan dari owner (/otak ajar) selalu dimasukkan ke prompt, jadi bisa diajari pelan-pelan.
 * Gemini hanya boleh memakai data yang kita kirim — dilarang mengarang angka.
 */
const fs = require('node:fs');
const path = require('node:path');

function create({ env, dataDir }) {
  const KEY = String(env.GEMINI_API_KEY || '').trim();
  const MODEL = String(env.GEMINI_MODEL || 'gemini-3.6-flash').trim();
  const FILE = path.join(dataDir, 'otak.json');
  let mem = { rules: [] };
  try { mem = { ...mem, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* baru */ }
  const save = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(mem, null, 1)); };

  const SYSTEM = [
    'Kamu asisten analisis crypto untuk komunitas trading berbahasa Indonesia.',
    'Tugasmu: menilai satu kandidat koin dari DATA yang diberikan, lalu putuskan PANTAU atau SKIP.',
    'ATURAN KERAS:',
    '1. Pakai HANYA angka dan fakta di DATA. Jangan mengarang harga, berita, atau level.',
    '2. Kalau data kurang jelas, pilih SKIP dan sebut apa yang kurang.',
    '3. Ini bukan sinyal dan bukan saran finansial. Jangan menyuruh beli/jual, jangan beri target harga.',
    '4. Aturan dari owner (di bawah) LEBIH PENTING daripada penilaianmu sendiri. Patuhi urutannya.',
    '5. Jawab singkat, Bahasa Indonesia santai. Balas HANYA JSON: {"verdict":"PANTAU"|"SKIP","alasan":"maks 2 kalimat","risiko":"maks 1 kalimat","aturan_dipakai":[nomor aturan owner yang kamu pakai]}'
  ].join('\n');

  async function nilai(data) {
    if (!KEY) return null;
    const rules = mem.rules.map((r, i) => `${i + 1}. ${r}`).join('\n') || '(belum ada aturan dari owner)';
    const body = {
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: `ATURAN OWNER:\n${rules}\n\nDATA:\n${JSON.stringify(data)}` }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json', maxOutputTokens: 4000 }
    };
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(40_000)
    });
    if (!res.ok) {
      const t = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Gemini HTTP ${res.status}: ${t.replace(KEY, '***')}`);
    }
    const j = await res.json();
    const txt = j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    let out;
    try { out = JSON.parse(txt.replace(/^```json\s*|```$/g, '').trim()); } catch { throw new Error('Gemini membalas format tidak valid'); }
    const verdict = String(out.verdict || '').toUpperCase() === 'PANTAU' ? 'PANTAU' : 'SKIP';
    return { verdict, alasan: String(out.alasan || '').slice(0, 400), risiko: String(out.risiko || '').slice(0, 250) };
  }

  return {
    active: Boolean(KEY),
    model: MODEL,
    nilai,
    rules: () => [...mem.rules],
    ajar(teks) { mem.rules.push(String(teks).trim().slice(0, 500)); if (mem.rules.length > 40) mem.rules.shift(); save(); return mem.rules.length; },
    hapus(n) { if (n < 1 || n > mem.rules.length) return false; mem.rules.splice(n - 1, 1); save(); return true; }
  };
}

module.exports = { create };
