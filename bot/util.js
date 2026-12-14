'use strict';

/** Helper murni (tanpa Discord) supaya gampang dites. */

const WIB_MS = 7 * 60 * 60 * 1000;

// Antrean per kunci: pekerjaan untuk kunci yang sama jalan satu-satu, kunci berbeda tetap paralel.
function createLocker() {
  const tails = new Map();
  return function withLock(key, fn) {
    const prev = tails.get(key) || Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => {});
    tails.set(key, tail);
    tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return run;
  };
}

// "23:00-06:00" → { from: 1380, to: 360 } (menit WIB), kosong/salah → null
function parseQuiet(text) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\s*$/.exec(String(text || ''));
  if (!m) return null;
  const [a, b, c, d] = m.slice(1).map(Number);
  if (a > 23 || c > 23 || b > 59 || d > 59) return null;
  const from = a * 60 + b;
  const to = c * 60 + d;
  return from === to ? null : { from, to };
}

function isQuiet(range, nowMs = Date.now()) {
  if (!range) return false;
  const d = new Date(nowMs + WIB_MS);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  return range.from < range.to ? mins >= range.from && mins < range.to : mins >= range.from || mins < range.to;
}

// Batas jumlah ping per jam (max 0 = tanpa batas)
function createPingBudget(max) {
  const log = [];
  const prune = (now) => {
    while (log.length && now - log[0] > 3_600_000) log.shift();
  };
  return {
    full(now = Date.now()) {
      if (!max) return false;
      prune(now);
      return log.length >= max;
    },
    note(now = Date.now()) {
      log.push(now);
    },
    count(now = Date.now()) {
      prune(now);
      return log.length;
    },
  };
}

const wibMonth = (ms) => new Date(ms + WIB_MS).toISOString().slice(0, 7);

function prevMonthKey(ms) {
  const d = new Date(ms + WIB_MS);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
}

const normText = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 80);

// Kunci isi pembayaran untuk mengenali notifikasi kembar dari jalur berbeda ('' = terlalu kosong untuk dicocokkan)
function dupKey({ amount, supporter, message }) {
  if (!supporter && !message) return '';
  return [Math.round(Number(amount)) || 0, normText(supporter), normText(message)].join('|');
}

module.exports = { createLocker, parseQuiet, isQuiet, createPingBudget, wibMonth, prevMonthKey, dupKey, normText };
