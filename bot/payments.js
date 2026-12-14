'use strict';

/**
 * Logika pembayaran (murni, tanpa Discord): hitung hari dari nominal, baca pesan notifikasi Sociabuzz,
 * cari siapa pembayarnya. Dipisah dari index.js supaya gampang dites.
 */

const crypto = require('node:crypto');

const MAX_DAYS = 3650;

const DEFAULT_PRICING = {
  daily: 5000,
  packages: [
    { days: 30, price: 100000 },
    { days: 90, price: 270000 },
    { days: 180, price: 480000 },
    { days: 365, price: 900000 },
  ],
};

const group = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const rp = (n) => `Rp${group(n)}`;

function packageLabel(days) {
  if (days === 365) return '1 Tahun';
  if (days % 30 === 0 && days < 365) return `${days / 30} Bulan`;
  return `${days} Hari`;
}

const posInt = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 && n <= 1e12 ? Math.floor(n) : null;
};

// Rapikan data harga dari file / input apa pun menjadi bentuk yang pasti benar.
function normalizePricing(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const dailyN = Number(src.daily);
  const daily = Number.isFinite(dailyN) && dailyN >= 0 && dailyN <= 1e12 ? Math.floor(dailyN) : DEFAULT_PRICING.daily;
  const byDays = new Map();
  const list = Array.isArray(src.packages) ? src.packages : DEFAULT_PRICING.packages;
  for (const p of list) {
    const days = posInt(p?.days);
    const price = posInt(p?.price);
    if (days && price && days <= MAX_DAYS) byDays.set(days, { days, price });
  }
  const packages = [...byDays.values()].sort((a, b) => a.days - b.days).slice(0, 20);
  return { daily, packages };
}

// Nominal → jumlah hari. Paket terbesar dipakai dulu, sisanya dihitung harian.
function calcDays(amount, pricingRaw) {
  const pricing = normalizePricing(pricingRaw);
  let rem = Math.floor(Number(amount));
  const out = { days: 0, parts: [], leftover: 0, ok: false, reason: '' };
  if (!Number.isFinite(rem) || rem <= 0) {
    out.reason = 'Nominal tidak valid.';
    return out;
  }
  for (const pkg of [...pricing.packages].sort((a, b) => b.days - a.days)) {
    const n = Math.floor(rem / pkg.price);
    if (n > 0) {
      out.days += n * pkg.days;
      rem -= n * pkg.price;
      out.parts.push({ label: packageLabel(pkg.days), count: n, days: n * pkg.days });
    }
  }
  if (pricing.daily > 0) {
    const n = Math.floor(rem / pricing.daily);
    if (n > 0) {
      out.days += n;
      rem -= n * pricing.daily;
      out.parts.push({ label: 'Harian', count: n, days: n });
    }
  }
  out.leftover = rem;
  if (out.days < 1) out.reason = `Nominal belum cukup untuk paket terkecil${pricing.daily > 0 ? ` (${rp(pricing.daily)}/hari)` : ''}.`;
  else if (out.days > MAX_DAYS) out.reason = `Hasilnya ${out.days} hari, lebih dari batas ${MAX_DAYS} hari. Cek manual.`;
  else out.ok = true;
  return out;
}

function describeParts(calc) {
  return calc.parts.map((p) => (p.label === 'Harian' ? `${p.days} hari harian` : `${p.count > 1 ? `${p.count}× ` : ''}${p.label}`)).join(' + ');
}

/* ───────────────────────── Baca nominal & teks ───────────────────────── */

// "5.000" → 5000, "5,000" → 5000, "5.000,00" → 5000, "Rp 1.250.000" → 1250000
function parseIdr(input) {
  if (typeof input === 'number') return Number.isFinite(input) && input > 0 ? Math.round(input) : NaN;
  let s = String(input ?? '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return NaN;
  const m = s.match(/^(.*?)[.,](\d{1,2})$/);
  if (m) s = m[1] || '0'; // buang sen di belakang koma/titik
  s = s.replace(/[.,]/g, '');
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

const FIELD_AMOUNT = /(amount|jumlah|nominal|total|donasi|dukungan)/i;
const FIELD_SUPPORTER = /(supporter|pendukung|donatur|donor|pengirim|dari|from|nama|name)/i;
const FIELD_MESSAGE = /(pesan|message|note|catatan|komentar|comment)/i;

const stripMd = (s) => String(s ?? '').replace(/[*_`~>|]/g, ' ').replace(/\s+/g, ' ').trim();

// Pesan notifikasi Discord dari Sociabuzz (isi biasa + embed) → { text, amount, currency, supporter, message }
function extractFromMessage({ content = '', embeds = [] } = {}) {
  const fields = [];
  const lines = [];
  if (content) lines.push(String(content));
  for (const e of embeds || []) {
    if (!e) continue;
    for (const part of [e.author?.name, e.title, e.description, e.footer?.text]) if (part) lines.push(String(part));
    for (const f of e.fields || []) {
      if (!f) continue;
      fields.push({ name: stripMd(f.name), value: String(f.value ?? '') });
      lines.push(`${f.name}: ${f.value}`);
    }
  }
  const text = lines.join('\n');
  const result = { text, amount: NaN, currency: 'IDR', supporter: '', message: '' };

  const fAmount = fields.find((f) => FIELD_AMOUNT.test(f.name) && Number.isFinite(parseIdr(f.value)));
  if (fAmount) {
    result.amount = parseIdr(fAmount.value);
    if (/\b(usd|eur|sgd|myr|aud|gbp)\b|[$€£]/i.test(fAmount.value) && !/\b(rp|idr)\b/i.test(fAmount.value)) result.currency = 'OTHER';
  } else {
    const flat = text.replace(/\*\*/g, '');
    const idr = flat.match(/(?:rp\.?|idr)\s*([\d][\d.,]*)/i) || flat.match(/([\d][\d.,]*)\s*(?:idr|rupiah)\b/i);
    if (idr) result.amount = parseIdr(idr[1]);
    else if (/\b(usd|eur|sgd|myr|aud|gbp)\b|[$€£]/i.test(flat)) result.currency = 'OTHER';
  }

  const fSup = fields.find((f) => FIELD_SUPPORTER.test(f.name) && !FIELD_MESSAGE.test(f.name) && !FIELD_AMOUNT.test(f.name));
  const fMsg = fields.find((f) => FIELD_MESSAGE.test(f.name));
  if (fSup) result.supporter = stripMd(fSup.value);
  if (fMsg) result.message = String(fMsg.value).replace(/\s+/g, ' ').trim();
  return result;
}

const SNOWFLAKE = /(?<!\d)\d{17,20}(?!\d)/g;

// ID Discord yang ditulis pembayar (bisa <@123…> atau angka saja), urut dari yang pertama muncul
function findIds(text) {
  const t = String(text ?? '');
  const seen = new Set();
  for (const m of t.matchAll(/<@!?(\d{17,20})>/g)) seen.add(m[1]);
  for (const m of t.matchAll(SNOWFLAKE)) seen.add(m[0]);
  return [...seen].slice(0, 5);
}

// Calon username yang dicari di server, maksimal 6, yang paling mungkin dulu
const NAME_STOP = new Set(['discord', 'dc', 'id', 'username', 'user', 'nama', 'name', 'pesan', 'message', 'untuk', 'buat', 'member', 'membership', 'apotheosis', 'thanks', 'makasih', 'terima', 'kasih', 'dari', 'halo', 'hai', 'min', 'admin', 'bayar', 'paket', 'bulan', 'hari', 'anonymous', 'anonim', 'someone']);
function candidateNames(supporter = '', message = '', whole = '') {
  const out = [];
  const add = (s) => {
    const v = String(s ?? '').replace(/^@+/, '').trim();
    if (v.length >= 2 && v.length <= 32 && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  };
  const noText = !message && !supporter;
  whole = stripMd(whole);
  const body = `${message} ${supporter} ${noText ? whole : ''}`;
  for (const m of body.matchAll(/@([\w.]{2,32})/g)) add(m[1]);
  if (message && !/\s/.test(message.trim())) add(message);
  add(supporter);
  const words = (s) =>
    String(s ?? '')
      .split(/[\s,;:!?()\[\]{}<>"'|/\\=]+/)
      .map((w) => w.replace(/^@+|\.+$/g, ''))
      .filter((w) => w.length >= 3 && !NAME_STOP.has(w.toLowerCase()) && !/^[\d.,]+$/.test(w));
  for (const w of words(message)) add(w);
  for (const w of words(supporter)) add(w);
  if (noText) for (const w of words(whole).slice(0, 12)) add(w);
  return out.slice(0, 6);
}

/* ───────────────────────── Webhook HTTP (opsional) ───────────────────────── */

const pickKey = (o, keys) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  return undefined;
};

// Isi POST Sociabuzz → { id, amount, currency, supporter, message, createdAt }
function mapHttpPayload(body) {
  let b = body && typeof body === 'object' ? body : {};
  if (b.data && typeof b.data === 'object' && !Array.isArray(b.data)) b = { ...b, ...b.data };
  const cur = String(pickKey(b, ['currency']) ?? '').toUpperCase();
  const curSettled = String(pickKey(b, ['currency_settled']) ?? '').toUpperCase();
  let amount = NaN;
  let currency = 'IDR';
  if (cur === 'IDR' || (!cur && !curSettled)) amount = parseIdr(pickKey(b, ['amount', 'amount_raw', 'nominal']) ?? '');
  else if (curSettled === 'IDR') amount = parseIdr(pickKey(b, ['amount_settled']) ?? '');
  else currency = cur || curSettled || 'OTHER';
  return {
    id: String(pickKey(b, ['id', 'transaction_id', 'order_id']) ?? ''),
    amount,
    currency: currency === 'OTHER' || currency === 'IDR' ? currency : 'OTHER',
    supporter: stripMd(pickKey(b, ['supporter', 'supporter_name', 'name', 'donor', 'donator']) ?? ''),
    message: String(pickKey(b, ['message', 'note', 'pesan']) ?? '').replace(/\s+/g, ' ').trim(),
    createdAt: String(pickKey(b, ['created_at', 'createdAt', 'timestamp', 'date']) ?? ''),
  };
}

// Sidik jari pembayaran supaya notifikasi yang sama tidak diproses dua kali
function fingerprint(p, now = Date.now()) {
  const base = [p.id, p.createdAt, p.amount, p.supporter, p.message].join('|');
  const bucket = p.id || p.createdAt ? '' : `|${Math.floor(now / 60_000)}`;
  return `sb:${crypto.createHash('sha1').update(base + bucket).digest('hex').slice(0, 20)}`;
}

const TOKEN_HEADERS = ['sb-webhook-token', 'x-webhook-token', 'x-sociabuzz-token', 'x-sb-token', 'x-api-key', 'authorization', 'token'];

function tokenMatches(given, expected) {
  if (!given || !expected) return false;
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

// Token boleh datang lewat header, query ?token=, atau isi JSON
function verifyToken({ headers = {}, query = {}, body = {} }, expected) {
  const candidates = [];
  for (const h of TOKEN_HEADERS) {
    const v = headers[h];
    if (v) candidates.push(String(v).replace(/^Bearer\s+/i, ''));
  }
  for (const k of ['token', 'webhook_token', 'sb_webhook_token']) {
    if (query[k]) candidates.push(String(query[k]));
    if (body && body[k]) candidates.push(String(body[k]));
  }
  return candidates.some((c) => tokenMatches(c, expected));
}

module.exports = {
  MAX_DAYS,
  DEFAULT_PRICING,
  rp,
  packageLabel,
  normalizePricing,
  calcDays,
  describeParts,
  parseIdr,
  extractFromMessage,
  findIds,
  candidateNames,
  mapHttpPayload,
  fingerprint,
  verifyToken,
};
