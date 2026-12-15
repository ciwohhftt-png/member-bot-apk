'use strict';
// Aturan gaya tulisan dari owner (/otak). Dipakai Gemini saat menulis komentar; tidak mengubah angka atau skor.
const fs = require('node:fs');
const path = require('node:path');

function create({ env, dataDir }) {
  const FILE = path.join(dataDir, 'otak.json');
  let mem = { rules: [] };
  try { mem = { ...mem, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* baru */ }
  const save = () => { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(mem, null, 1)); };
  return {
    active: Boolean(String(env.GEMINI_API_KEY || '').trim()),
    rules: () => [...mem.rules],
    ajar(teks) { mem.rules.push(String(teks).trim().slice(0, 500)); if (mem.rules.length > 40) mem.rules.shift(); save(); return mem.rules.length; },
    hapus(n) { if (n < 1 || n > mem.rules.length) return false; mem.rules.splice(n - 1, 1); save(); return true; }
  };
}

module.exports = { create };
