'use strict';
/*
 * Bot Discord: Berita crypto + Membership dengan pembayaran manual.
 *  • Berita     : RSS crypto, diterjemahkan ke Indonesia, dikirim otomatis. /berita untuk kirim manual
 *  • Membership : role + masa aktif, pengingat H-3 & H-1, role dicabut saat habis
 *  • Pembayaran : member transfer → /bayar bukti → owner tekan Setujui / Tolak → role aktif
 *  • Backup     : data member & harga harian ke DM owner, /backup dan /restore
 */

require('dotenv').config({ path: require('node:path').join(__dirname, '.env') });
const fs = require('node:fs');
const path = require('node:path');
const web = require('./web.js');
const screenerLib = require('./screener.js');
const otakLib = require('./otak.js');
const sites = require('./sites.js');
const { riset } = require('./riset.js');
const {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  Colors,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
  PermissionsBitField,
  REST,
  Routes,
  SlashCommandBuilder
} = require('discord.js');

/* ───────────────────────── Config ───────────────────────── */

const env = process.env;
const REQUIRED = ['DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'OWNER_ID', 'MEMBER_ROLE_ID'];
const missing = REQUIRED.filter((key) => !(env[key] || '').trim());
if (missing.length) {
  console.error(`❌ File .env belum lengkap. Isi dulu: ${missing.join(', ')}`);
  process.exit(1);
}

const CFG = {
  token: env.DISCORD_TOKEN.trim(),
  clientId: env.CLIENT_ID.trim(),
  guildId: env.GUILD_ID.trim(),
  ownerId: env.OWNER_ID.trim(),
  roleId: env.MEMBER_ROLE_ID.trim(),
  logChannelId: (env.LOG_CHANNEL_ID || '').trim(),
  dmMembers: (env.DM_MEMBERS || 'true').trim().toLowerCase() !== 'false',
  community: (env.COMMUNITY_NAME || 'APOTHEOSIS').trim() || 'APOTHEOSIS',
  allowedRoleIds: (env.ALLOWED_ROLE_ID || '').split(',').map((x) => x.trim()).filter(Boolean),
  newsChannelId: (env.NEWS_CHANNEL_ID || '').trim(),
  backupChannelId: (env.BACKUP_CHANNEL_ID || '').trim()
};

const DAY = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 5 * 60 * 1000; // cek member yang habis tiap 5 menit
const REMIND_DAYS = [3, 1]; // pengingat H-3 dan H-1

const INVITE_PERMS = new PermissionsBitField([
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.MentionEveryone
]).bitfield;
const INVITE_URL = `https://discord.com/oauth2/authorize?client_id=${CFG.clientId}&permissions=${INVITE_PERMS}&scope=bot%20applications.commands`;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const getGuild = async () => client.guilds.cache.get(CFG.guildId) ?? (await client.guilds.fetch(CFG.guildId));

/* ───────────────── Database (file JSON sederhana) ───────────────── */

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'members.json');
const PRICING_FILE = path.join(DATA_DIR, 'pricing.json');
const CLAIM_FILE = path.join(DATA_DIR, 'claims.json');

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    const rusak = `${file}.rusak-${Date.now()}`;
    try {
      fs.renameSync(file, rusak);
    } catch { /* abaikan */ }
    console.warn(`⚠️ ${path.basename(file)} rusak. Dibackup ke ${path.basename(rusak)}, mulai dari awal.`);
    return fallback;
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file); // tulis atomik biar file tidak rusak kalau HP mati mendadak
}

const db = loadJson(DB_FILE, {});
const saveDb = () => writeJson(DB_FILE, db);

/* ───────────────────────── Helper ───────────────────────── */

const ts = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`; // timestamp Discord (ikut zona waktu pembaca)
const rupiah = (n) => `Rp${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
const ephemeral = (content) => ({ content, flags: MessageFlags.Ephemeral });

async function getJson(url, headers = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': 'crypto-member-bot/1.0', ...headers },
      signal: AbortSignal.timeout(10_000)
    });
  } catch (err) {
    throw new Error(
      err?.name === 'TimeoutError' ? 'API kelamaan merespons, coba lagi.' : 'Gagal konek ke API. Cek internet kamu.'
    );
  }
  if (res.status === 429) throw new Error('Kena rate limit API. Tunggu sekitar 1 menit lalu coba lagi.');
  if (!res.ok) throw new Error(`API error (${res.status}). Coba lagi nanti.`);
  return res.json();
}

const DISCORD_ERRORS = {
  10003: 'Channel tidak ketemu. Cek ID channel di .env.',
  10007: 'User itu tidak ada di server ini.',
  10011: 'Role tidak ketemu. Cek MEMBER_ROLE_ID di .env.',
  50001: 'Bot tidak punya akses ke channel/server itu (Missing Access).',
  50007: 'User menutup DM-nya.',
  50013:
  'Bot tidak punya izin. Pastikan bot punya izin Manage Roles / Send Messages, dan role bot ada DI ATAS role member.'
};
const explain = (err) => DISCORD_ERRORS[err?.code] || err?.message || 'Terjadi error yang tidak dikenal.';

// Kabari owner: ke channel log kalau diisi, kalau tidak lewat DM
async function notifyOwner(text) {
  if (CFG.logChannelId) {
    try {
      const channel = await client.channels.fetch(CFG.logChannelId);
      if (channel?.isTextBased()) {
        await channel.send({ content: text, allowedMentions: { parse: [] } });
        return;
      }
    } catch (err) {
      console.warn('Channel log gagal dipakai, coba DM owner:', explain(err));
    }
  }
  try {
    const owner = await client.users.fetch(CFG.ownerId);
    await owner.send(text);
  } catch (err) {
    console.error('Gagal kirim notifikasi ke owner:', explain(err));
  }
}

// Kirim DM ke member. Return true kalau terkirim, false kalau dimatikan / DM member ditutup.
async function dmMember(member, payload) {
  if (!CFG.dmMembers || !member) return false;
  try {
    await member.send(typeof payload === 'string' ? { content: payload } : payload);
    return true;
  } catch {
    return false; // DM member ditutup — abaikan
  }
}

/* ───────────────────── Template pesan DM ke member ───────────────────── */

const nameOf = (member) => member?.displayName || member?.user?.username || 'Member';

const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// Format tanggal WIB (UTC+7), contoh: "Selasa, 15 Desember 2026 • 10.33 WIB". Dihitung manual, tidak bergantung ICU di HP.
function wib(ms) {
  const d = new Date(ms + 7 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${HARI[d.getUTCDay()]}, ${d.getUTCDate()} ${BULAN[d.getUTCMonth()]} ${d.getUTCFullYear()} • ${pad(d.getUTCHours())}.${pad(d.getUTCMinutes())} WIB`;
}

const dmEmbed = (color, title, description) =>
new EmbedBuilder().setColor(color).setTitle(title).setDescription(description);

const detailBlock = (rows) => `**DETAIL MEMBERSHIP**\n${rows.map(([k, v]) => `> **${k}:** ${v}`).join('\n')}`;

function welcomeMessage(guild, member, rec, days, renewed) {
  const name = nameOf(member);
  const intro = renewed ?
  `Halo, **${name}**!\n\nTerima kasih sudah memperpanjang! Membership **${rec.plan}** kamu sudah diperbarui, jadi akses ke **${CFG.community}** tetap terbuka tanpa jeda. 💎\n\nSenang sekali kamu masih bersama kami. Semoga setiap analisis dan diskusi di sini terus bermanfaat!` :
  `Halo, **${name}**!\n\nYeay! Membership **${rec.plan}** kamu sudah aktif. Selamat bergabung di **${CFG.community}**! ✨\n\nTerima kasih sudah menjadi bagian dari komunitas kami. Semoga betah dan menikmati setiap analisis serta diskusi di sini!`;
  const detail = detailBlock([
  ['Paket', rec.plan],
  [renewed ? 'Perpanjangan' : 'Durasi', `${days} Hari`],
  ['Status', 'Aktif'],
  ['Aktif hingga', wib(rec.expiresAt)]]
  );
  return {
    embeds: [
    dmEmbed(
      Colors.Gold,
      renewed ? '💎 Membership Diperpanjang!' : `✨ Selamat Datang di ${CFG.community}!`,
      `${intro}\n\n${detail}\n\nSelamat menikmati setiap analisis dan diskusi di ${CFG.community}!`
    )]

  };
}

function reminderMessage(guild, member, rec) {
  const detail = detailBlock([
  ['Paket', rec.plan],
  ['Status', 'Segera berakhir'],
  ['Berakhir pada', wib(rec.expiresAt)]]
  );
  return {
    embeds: [
    dmEmbed(
      Colors.Orange,
      '⏳ Membership Segera Berakhir',
      `Halo, **${nameOf(member)}**!\n\nMembership **${rec.plan}** kamu akan berakhir ${ts(rec.expiresAt)}.\n\nAgar akses ke **${CFG.community}** tetap berjalan tanpa jeda, perpanjang lewat command **/bayar bukti** sebelum waktunya. Kami berharap bisa terus bersamamu!\n\n${detail}`
    )]

  };
}

function expiredMessage(guild, member, rec) {
  const detail = detailBlock([
  ['Paket', rec.plan],
  ['Status', 'Berakhir'],
  ['Berakhir pada', wib(rec.expiresAt)]]
  );
  return {
    embeds: [
    dmEmbed(
      Colors.DarkGrey,
      '🌙 Membership Telah Berakhir',
      `Halo, **${nameOf(member)}**!\n\nTerima kasih sudah menjadi bagian dari **${CFG.community}**. Membership **${rec.plan}** kamu telah berakhir dan akses eksklusif kini ditutup.\n\nPintu kami selalu terbuka. Kapan pun kamu ingin kembali, pakai **/bayar bukti** dan kami siap menyambutmu lagi.\n\n${detail}`
    )]

  };
}

/* ───────────────────── Membership: expiry & pengingat ───────────────────── */

async function expireMember(guild, userId, rec) {
  let member = null;
  try {
    member = await guild.members.fetch(userId);
  } catch (err) {
    if (err?.code !== 10007) throw err; // 10007 = user sudah keluar dari server
  }

  if (member) await member.roles.remove(CFG.roleId, 'Membership habis');

  rec.status = 'expired';
  rec.expiredAt = Date.now();
  saveDb();

  await notifyOwner(
    `⏰ Membership <@${userId}> (${rec.plan}) sudah habis${member ? ' — role dicabut.' : ' (user sudah keluar dari server).'}`
  );
  await dmMember(member, expiredMessage(guild, member, rec));
}

async function remindMember(guild, userId, rec) {
  await notifyOwner(`⏳ Membership <@${userId}> (${rec.plan}) berakhir ${ts(rec.expiresAt)}.`);
  if (!CFG.dmMembers) return;
  try {
    const member = await guild.members.fetch(userId);
    await dmMember(member, reminderMessage(guild, member, rec));
  } catch {

    /* user sudah keluar dari server — abaikan */}
}

let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    const guild = await getGuild();
    const now = Date.now();

    for (const [userId, rec] of Object.entries(db)) {
      if (rec.status !== 'active') continue;
      if (!Array.isArray(rec.reminded)) rec.reminded = [];
      const left = rec.expiresAt - now;

      if (left <= 0) {
        try {
          await expireMember(guild, userId, rec);
        } catch (err) {
          console.error(`Gagal memproses member habis ${userId}:`, explain(err));
          if (!rec.failNotified) {
            rec.failNotified = true; // kabari sekali saja biar tidak spam tiap 5 menit
            saveDb();
            await notifyOwner(`⚠️ Gagal cabut role <@${userId}> yang sudah habis: ${explain(err)}`);
          }
        }
        continue;
      }

      const due = REMIND_DAYS.filter((d) => left <= d * DAY && !rec.reminded.includes(d));
      if (due.length) {
        rec.reminded.push(...due);
        saveDb();
        await remindMember(guild, userId, rec);
      }
    }
  } catch (err) {
    console.error('Sweep gagal:', explain(err));
  } finally {
    sweeping = false;
  }
}

/* ───────────────────────── Command: /member ───────────────────────── */

async function memberTambah(i) {
  const user = i.options.getUser('user', true);
  const days = i.options.getInteger('hari', true);
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = await getGuild();
  const member = await guild.members.fetch(user.id); // error 10007 kalau user tidak ada di server
  await member.roles.add(CFG.roleId, `Membership +${days} hari`);

  const now = Date.now();
  const prev = db[user.id];
  const stillActive = prev?.status === 'active' && prev.expiresAt > now;
  const plan = (i.options.getString('paket') || '').trim() || prev?.plan || 'Premium';
  const expiresAt = (stillActive ? prev.expiresAt : now) + days * DAY;

  db[user.id] = {
    plan,
    status: 'active',
    startedAt: stillActive ? prev.startedAt : now,
    expiresAt,
    // pengingat yang sudah "lewat" sejak awal tidak perlu dikirim
    reminded: REMIND_DAYS.filter((d) => expiresAt - now <= d * DAY)
  };
  saveDb();

  // Pesan sambutan ke member (hasilnya dilaporkan ke owner)
  const dmSent = await dmMember(member, welcomeMessage(guild, member, db[user.id], days, stillActive));
  const dmInfo = !CFG.dmMembers ?
  'Dimatikan (DM_MEMBERS=false)' :
  dmSent ?
  '✅ Terkirim' :
  '⚠️ Gagal — DM member ditutup';

  const embed = new EmbedBuilder().
  setColor(Colors.Green).
  setTitle(stillActive ? '🔁 Membership diperpanjang' : '✅ Membership aktif').
  addFields(
    { name: 'Member', value: `<@${user.id}>`, inline: true },
    { name: 'Paket', value: plan, inline: true },
    { name: 'Tambah', value: `${days} hari`, inline: true },
    { name: 'Berakhir', value: `${ts(expiresAt, 'F')} (${ts(expiresAt)})` },
    { name: 'DM sambutan', value: dmInfo }
  );
  return i.editReply({ embeds: [embed] });
}

async function memberCabut(i) {
  const user = i.options.getUser('user', true);
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = await getGuild();
  let inServer = true;
  try {
    const member = await guild.members.fetch(user.id);
    await member.roles.remove(CFG.roleId, 'Membership dicabut owner');
  } catch (err) {
    if (err?.code !== 10007) throw err;
    inServer = false;
  }

  const rec = db[user.id];
  if (rec) {
    rec.status = 'revoked';
    rec.revokedAt = Date.now();
    saveDb();
  }

  return i.editReply(
    `🚫 Membership <@${user.id}> dicabut${inServer ? ' dan role dilepas' : ' (user sudah tidak ada di server)'}.${rec ? '' : ' Catatan: user ini belum tercatat di database.'}`
  );
}

async function memberCek(i) {
  const user = i.options.getUser('user', true);
  const rec = db[user.id];
  if (!rec) {
    return i.reply({ content: `❔ <@${user.id}> belum pernah tercatat sebagai member.`, flags: MessageFlags.Ephemeral });
  }

  const label = { active: '✅ Aktif', expired: '⏰ Habis', revoked: '🚫 Dicabut' }[rec.status] || rec.status;
  const embed = new EmbedBuilder().
  setColor(rec.status === 'active' ? Colors.Green : Colors.Red).
  setTitle('Status membership').
  addFields(
    { name: 'Member', value: `<@${user.id}>`, inline: true },
    { name: 'Status', value: label, inline: true },
    { name: 'Paket', value: rec.plan, inline: true },
    { name: 'Mulai', value: ts(rec.startedAt, 'D'), inline: true },
    {
      name: rec.status === 'active' ? 'Berakhir' : 'Berakhir (dulu)',
      value: `${ts(rec.expiresAt, 'F')} (${ts(rec.expiresAt)})`
    }
  );
  return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

async function memberList(i) {
  const all = Object.entries(db);
  const active = all.
  filter(([, r]) => r.status === 'active').
  sort((a, b) => a[1].expiresAt - b[1].expiresAt);

  if (!active.length) {
    return i.reply({ content: 'Belum ada member aktif.', flags: MessageFlags.Ephemeral });
  }

  const MAX = 25;
  const lines = active.slice(0, MAX).map(([id, r]) => `• <@${id}> — ${r.plan} · ${ts(r.expiresAt)}`);
  if (active.length > MAX) lines.push(`…dan ${active.length - MAX} lainnya`);

  const embed = new EmbedBuilder().
  setColor(Colors.Blurple).
  setTitle(`Member aktif (${active.length})`).
  setDescription(lines.join('\n')).
  setFooter({ text: `Total tercatat: ${all.length} • urut dari yang paling cepat habis` });
  return i.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

function memberRouter(i) {
  const sub = i.options.getSubcommand();
  if (sub === 'tambah') return memberTambah(i);
  if (sub === 'cabut') return memberCabut(i);
  if (sub === 'cek') return memberCek(i);
  if (sub === 'list') return memberList(i);
  return undefined;
}

/* ───────────────────────── Harga paket ───────────────────────── */

const DEFAULT_PRICING = {
  daily: 5000,
  packages: [
    { days: 30, price: 100000 },
    { days: 90, price: 270000 },
    { days: 180, price: 480000 },
    { days: 365, price: 900000 }
  ]
};

const isPricing = (p) =>
  Boolean(p) &&
  Number.isInteger(p.daily) && p.daily >= 0 &&
  Array.isArray(p.packages) &&
  p.packages.every((x) => x && Number.isInteger(x.days) && x.days > 0 && Number.isInteger(x.price) && x.price > 0);

let pricing = loadJson(PRICING_FILE, DEFAULT_PRICING);
if (!isPricing(pricing)) pricing = DEFAULT_PRICING;
pricing = structuredClone(pricing);
const savePricing = () => writeJson(PRICING_FILE, pricing);

// Pilihan yang bisa dibeli: harian (kalau harganya > 0) + semua paket
const offers = () => [
  ...(pricing.daily > 0 ? [{ days: 1, price: pricing.daily }] : []),
  ...pricing.packages.filter((p) => p.days > 1)
].sort((a, b) => a.days - b.days);

/* ───────────────────────── Command: /paket (owner) ───────────────────────── */

async function cmdPaket(i) {
  const days = i.options.getInteger('hari', true);
  const price = i.options.getInteger('harga', true);
  if (days === 1) {
    pricing.daily = price;
  } else {
    const rest = pricing.packages.filter((p) => p.days !== days);
    if (price > 0) rest.push({ days, price });
    if (rest.length > 20) return i.reply(ephemeral('❌ Maksimal 20 paket.'));
    pricing.packages = rest.sort((a, b) => a.days - b.days);
  }
  savePricing();
  return i.reply(ephemeral(price > 0 ? `✅ Paket ${days} hari: ${rupiah(price)}` : `🗑️ Paket ${days} hari dihapus.`));
}

/* ───────────────────── Pembayaran manual + bukti transfer ───────────────────── */

const PROOF_MAX_BYTES = 8 * 1024 * 1024;
const PROOF_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const CLAIM_KEEP = 500;

const claims = loadJson(CLAIM_FILE, { seq: 0, items: {} });
// Bot mati di tengah proses persetujuan: kembalikan ke antrean supaya tombolnya bisa ditekan lagi
for (const c of Object.values(claims.items)) if (c.status === 'processing') c.status = 'pending';

function saveClaims() {
  const done = Object.entries(claims.items).filter(([, c]) => c.status === 'approved' || c.status === 'rejected');
  for (const [id] of done.slice(0, Math.max(0, done.length - CLAIM_KEEP))) delete claims.items[id];
  writeJson(CLAIM_FILE, claims);
}

const sending = new Set(); // mencegah satu orang mengirim dua bukti bersamaan

// Bukti dikirim ke channel log; kalau channel itu kosong / gagal, ke DM owner
async function sendToOwner(payload) {
  if (CFG.logChannelId) {
    try {
      const channel = await getTextChannel(CFG.logChannelId, 'LOG_CHANNEL_ID');
      return await channel.send(payload);
    } catch (err) {
      console.warn('Channel log gagal dipakai, coba DM owner:', explain(err));
    }
  }
  const owner = await client.users.fetch(CFG.ownerId);
  return owner.send(payload);
}

async function payBukti(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const days = i.options.getInteger('paket', true);
  const file = i.options.getAttachment('bukti', true);
  const offer = offers().find((o) => o.days === days);
  if (!offer) return i.editReply('❌ Paket itu tidak ada. Pilih dari daftar yang muncul.');

  const ext = PROOF_TYPES[String(file.contentType || '').split(';')[0]];
  if (!ext) return i.editReply('❌ Bukti harus berupa foto (PNG, JPG, atau WEBP).');
  if (file.size > PROOF_MAX_BYTES) return i.editReply('❌ Foto terlalu besar, maksimal 8 MB.');

  const userId = i.user.id;
  const waiting = Object.values(claims.items).some((c) => c.userId === userId && c.status !== 'approved' && c.status !== 'rejected');
  if (waiting || sending.has(userId)) return i.editReply('⏳ Bukti kamu sebelumnya masih menunggu diperiksa owner.');
  sending.add(userId);
  try {
    // Foto diunduh lalu diunggah ulang, karena link lampiran Discord bisa kedaluwarsa
    const res = await fetch(file.url, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error('Foto gagal diunduh, coba kirim ulang.');
    const name = `bukti.${ext}`;
    const image = new AttachmentBuilder(Buffer.from(await res.arrayBuffer()), { name });

    claims.seq += 1;
    const id = String(claims.seq);
    const embed = new EmbedBuilder()
      .setColor(Colors.Orange)
      .setTitle(`💰 Bukti pembayaran #${id}`)
      .addFields(
        { name: 'Dari', value: `<@${userId}> (${i.user.username})` },
        { name: 'Paket', value: `${offer.days} hari`, inline: true },
        { name: 'Harga', value: rupiah(offer.price), inline: true }
      )
      .setImage(`attachment://${name}`)
      .setFooter({ text: 'Cek mutasi rekening/e-wallet dulu sebelum menyetujui. Foto bukti bisa dipalsukan.' });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`byr:ok:${id}`).setLabel('Setujui').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`byr:no:${id}`).setLabel('Tolak').setStyle(ButtonStyle.Danger)
    );

    // Dicatat dulu supaya tombolnya sudah dikenali; dihapus lagi kalau pesannya gagal terkirim
    claims.items[id] = { userId, days: offer.days, price: offer.price, status: 'pending', createdAt: Date.now() };
    saveClaims();
    try {
      await sendToOwner({ embeds: [embed], components: [row], files: [image], allowedMentions: { parse: [] } });
    } catch (err) {
      delete claims.items[id];
      saveClaims();
      console.error('Bukti bayar gagal dikirim ke owner:', explain(err));
      return i.editReply('❌ Bukti belum bisa diteruskan ke owner. Hubungi owner langsung.');
    }
    return i.editReply(`✅ Bukti #${id} terkirim (${offer.days} hari, ${rupiah(offer.price)}). Tunggu persetujuan owner, nanti dikabari lewat DM.`);
  } finally {
    sending.delete(userId);
  }
}

async function grantMembership(userId, days) {
  const guild = await getGuild();
  const member = await guild.members.fetch(userId);
  await member.roles.add(CFG.roleId, `Pembayaran disetujui, +${days} hari`);

  const now = Date.now();
  const prev = db[userId];
  const stillActive = prev?.status === 'active' && prev.expiresAt > now;
  const expiresAt = (stillActive ? prev.expiresAt : now) + days * DAY;
  db[userId] = {
    plan: `${days} Hari`,
    status: 'active',
    startedAt: stillActive ? prev.startedAt : now,
    expiresAt,
    reminded: REMIND_DAYS.filter((d) => expiresAt - now <= d * DAY)
  };
  saveDb();
  const dmSent = await dmMember(member, welcomeMessage(guild, member, db[userId], days, stillActive));
  return { expiresAt, dmSent };
}

async function handlePayButton(i) {
  const [, action, id] = i.customId.split(':');
  if (i.user.id !== CFG.ownerId) return i.reply(ephemeral('⛔ Hanya owner yang bisa memutuskan pembayaran.'));
  const claim = claims.items[id];
  if (!claim || claim.status !== 'pending') return i.reply(ephemeral('Pembayaran ini sudah diproses atau tidak ditemukan.'));

  claim.status = 'processing'; // dikunci sebelum await pertama, supaya klik dobel tidak memberi hari dua kali
  let note;
  try {
    await i.deferUpdate();
    if (action === 'ok') {
      const { expiresAt, dmSent } = await grantMembership(claim.userId, claim.days);
      claim.status = 'approved';
      note = `✅ Disetujui. Aktif sampai ${wib(expiresAt)}.${dmSent ? '' : ' DM ke member tidak terkirim.'}`;
    } else {
      claim.status = 'rejected';
      note = '🚫 Ditolak.';
    }
    claim.decidedAt = Date.now();
    saveClaims();
  } catch (err) {
    claim.status = 'pending';
    console.error(`Gagal memproses pembayaran #${id}:`, explain(err));
    return i.followUp(ephemeral(`❌ Belum bisa diproses: ${explain(err)} Tombolnya bisa ditekan lagi.`));
  }

  if (action !== 'ok') {
    try {
      const user = await client.users.fetch(claim.userId);
      await dmMember(user, `Maaf, bukti pembayaran #${id} belum bisa disetujui. Cek lagi transfernya atau hubungi owner.`);
    } catch { /* DM tertutup */ }
  }
  return i.editReply({ content: note, components: [] });
}

/* ───────────────────────── Berita ───────────────────────── */

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const NEWS_INTERVAL_MS = clamp(Number(env.NEWS_INTERVAL_MIN) || 3, 1, 1440) * 60_000;
const NEWS_MAX_PER_CYCLE = clamp(Math.floor(Number(env.NEWS_MAX_PER_CYCLE)) || 5, 1, 10);
const NEWS_DELAY_MS = (env.NEWS_POST_DELAY_MS ?? '') === '' ? 3000 : Math.max(0, Number(env.NEWS_POST_DELAY_MS) || 0);
const NEWS_MAX_AGE_MS = 12 * 60 * 60 * 1000; // berita lebih tua dari 12 jam tidak dikirim
const NEWS_SEEN_LIMIT = 1500;
const NEWS_MENTION = (env.NEWS_MENTION || 'everyone').trim().toLowerCase(); // everyone | none | ID role
const NEWS_FILE = path.join(DATA_DIR, 'news-seen.json');

const DEFAULT_FEEDS = [
{ name: 'Cointelegraph', url: 'https://cointelegraph.com/rss', lang: 'en' },
{ name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml', lang: 'en' },
{ name: 'Decrypt', url: 'https://decrypt.co/feed', lang: 'en' },
{ name: 'The Block', url: 'https://www.theblock.co/rss.xml', lang: 'en' },
{ name: 'Bitcoin Magazine', url: 'https://bitcoinmagazine.com/feed', lang: 'en' },
{ name: 'BeInCrypto', url: 'https://beincrypto.com/feed/', lang: 'en' },
{ name: 'Bitcoin.com News', url: 'https://news.bitcoin.com/feed/', lang: 'en' },
{ name: 'CryptoSlate', url: 'https://cryptoslate.com/feed/', lang: 'en' },
{ name: 'Glassnode (OnChain)', url: 'https://insights.glassnode.com/rss/', lang: 'en' },
{ name: 'Chainalysis (OnChain)', url: 'https://www.chainalysis.com/feed/', lang: 'en' },
{ name: 'Cointelegraph Hacks', url: 'https://cointelegraph.com/rss/tag/hacks', lang: 'en' },
{ name: 'The Defiant (DeFi)', url: 'https://thedefiant.io/api/feed', lang: 'en' },
{ name: 'Protos', url: 'https://protos.com/feed/', lang: 'en' },
{ name: 'Ethereum Foundation', url: 'https://blog.ethereum.org/en/feed.xml', lang: 'en' }];


// Format NEWS_FEEDS: Nama|URL|bahasa, dipisah koma. Bahasa "id" = tidak diterjemahkan.
function parseFeeds(text) {
  const list = String(text || '').
  split(',').
  map((entry) => entry.trim().split('|').map((x) => x.trim())).
  filter(([name, url]) => name && /^https?:\/\//.test(url || '')).
  map(([name, url, lang]) => ({ name, url, lang: (lang || 'en').toLowerCase() }));
  return list.length ? list : DEFAULT_FEEDS;
}
const NEWS_FEEDS = parseFeeds(env.NEWS_FEEDS);

// Daftar berita yang sudah pernah diproses (supaya tidak dikirim dobel)
function loadNews() {
  try {
    const j = JSON.parse(fs.readFileSync(NEWS_FILE, 'utf8'));
    return { seeded: Boolean(j.seeded), ids: Array.isArray(j.ids) ? j.ids : [] };
  } catch {
    return { seeded: false, ids: [] };
  }
}
const newsState = loadNews();
const newsSeen = new Set(newsState.ids);

function saveNews() {
  const ids = [...newsSeen].slice(-NEWS_SEEN_LIMIT);
  newsSeen.clear();
  for (const id of ids) newsSeen.add(id);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${NEWS_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ seeded: newsState.seeded, ids }, null, 2));
  fs.renameSync(tmp, NEWS_FILE);
}

/* --- baca RSS tanpa library tambahan --- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function cleanText(raw) {
  let t = String(raw ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  t = decodeEntities(t).replace(/<[^>]*>/g, ' ');
  return decodeEntities(t).replace(/\s+/g, ' ').trim();
}

function pick(block, names) {
  for (const n of names) {
    const m = block.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m && m[1].trim()) return m[1];
  }
  return '';
}

function normalizeLink(link) {
  try {
    const u = new URL(link);
    for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
    u.hash = '';
    return u.href;
  } catch {
    return link;
  }
}

const cut = (text, max) => text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

// Ambil 1-3 kalimat pertama sebagai ringkasan; buang kalimat promosi bawaan feed
function shapeSummary(text, title) {
  const t = text.
  replace(/The post .{0,300}? appeared first on .{0,100}$/i, '').
  replace(/\s*(Read more|Continue reading)\b.*$/i, '').
  trim();
  if (t.length < 40 || t.toLowerCase().startsWith(title.toLowerCase().slice(0, 40))) return '';
  let out = '';
  for (const sentence of t.split(/(?<=[.!?])\s+/).slice(0, 3)) {
    if (out && `${out} ${sentence}`.length > 380) break;
    out = `${out} ${sentence}`.trim();
  }
  return cut(out, 420);
}

// Ubah alamat gambar (bisa relatif atau diawali //) jadi URL penuh; buang gambar pelacak/iklan.
function absUrl(u, base) {
  try {
    const x = new URL(decodeEntities(String(u || '').trim()), base);
    return /^https?:$/.test(x.protocol) && !/(pixel|tracking|1x1|spacer|feedburner|\/ads?\/)/i.test(x.href) ? x.href : '';
  } catch {
    return '';
  }
}

// Cari foto artikel di RSS: media:content, media:thumbnail, enclosure, atau <img> pertama di isi artikel.
function findImage(block, base) {
  for (const tag of block.match(/<(?:media:content|media:thumbnail|enclosure)\b[^>]*>/gi) || []) {
    const url = (tag.match(/\burl=["']([^"']+)["']/i) || [])[1];
    const type = (tag.match(/\b(?:type|medium)=["']([^"']+)["']/i) || [])[1] || '';
    if (!url) continue;
    if (/^<media:thumbnail/i.test(tag) || /image/i.test(type) || !type && /\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i.test(url)) {
      const ok = absUrl(url, base);
      if (ok) return ok;
    }
  }
  const html = decodeEntities(block.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  for (const m of html.matchAll(/<img\b[^>]*?\b(?:data-src|src)=["']([^"']+)["']/gi)) {
    const ok = absUrl(m[1], base);
    if (ok) return ok;
  }
  return '';
}

// Kalau RSS tidak membawa foto, ambil dari halaman artikelnya (og:image / twitter:image)
async function fetchOgImage(link) {
  try {
    const res = await fetch(link, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; ApotheosisBot/1.0)', accept: 'text/html' },
      signal: AbortSignal.timeout(8_000)
    });
    if (!res.ok) return '';
    const html = (await res.text()).slice(0, 300_000);
    for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
      if (!/(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.test(tag)) continue;
      const ok = absUrl((tag.match(/\bcontent=["']([^"']+)["']/i) || [])[1], link);
      if (ok) return ok;
    }
  } catch {

    /* tanpa foto */}
  return '';
}

function parseFeed(xml, feed) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  const items = [];
  for (const b of blocks) {
    const title = cleanText(pick(b, ['title']));
    let link = cleanText(pick(b, ['link']));
    if (!link) {
      for (const tag of b.match(/<link\b[^>]*>/gi) || []) {
        const rel = (tag.match(/rel=["']([^"']+)["']/i) || [])[1];
        const href = (tag.match(/href=["']([^"']+)["']/i) || [])[1];
        if (href && (!rel || rel === 'alternate')) {
          link = href;
          break;
        }
      }
    }
    if (!link) {
      const g = cleanText(pick(b, ['guid', 'id']));
      if (/^https?:\/\//.test(g)) link = g;
    }
    link = normalizeLink(decodeEntities(link.trim()));
    if (!title || !/^https?:\/\//.test(link)) continue;

    const when = Date.parse(cleanText(pick(b, ['pubDate', 'published', 'updated', 'dc:date'])));
    const summary = shapeSummary(cleanText(pick(b, ['description', 'summary', 'content:encoded', 'content'])), title);
    items.push({ id: link, link, title, summary, image: findImage(b, link), source: feed.name, lang: feed.lang, time: Number.isFinite(when) ? when : Date.now() });
  }
  return items;
}

async function getText(url) {
  let res;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; ApotheosisBot/1.0)', accept: 'application/rss+xml, application/xml, text/xml, */*' },
      signal: AbortSignal.timeout(15_000)
    });
  } catch (err) {
    throw new Error(err?.name === 'TimeoutError' ? 'kelamaan merespons' : 'gagal konek');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// Semua feed dibaca bersamaan; feed yang gagal dilewati. Hasil: berita terbaru di urutan pertama.
const feedFailing = new Set();
async function fetchNews() {
  const results = await Promise.allSettled(NEWS_FEEDS.map(async (f) => parseFeed(await getText(f.url), f)));
  const ids = new Set();
  const items = [];
  results.forEach((r, idx) => {
    if (r.status !== 'fulfilled') {
      if (!feedFailing.has(NEWS_FEEDS[idx].name)) console.warn(`⚠️ Feed ${NEWS_FEEDS[idx].name} gagal dibaca: ${r.reason?.message || r.reason}`);
      feedFailing.add(NEWS_FEEDS[idx].name); // cukup diperingatkan sekali sampai feed itu pulih
      return;
    }
    feedFailing.delete(NEWS_FEEDS[idx].name);
    for (const it of r.value) {
      if (!ids.has(it.id)) {
        ids.add(it.id);
        items.push(it);
      }
    }
  });
  return items.sort((a, b) => b.time - a.time);
}

/* --- terjemahan (gratis, tanpa API key): Google Translate, cadangan MyMemory --- */

async function translate(text, from = 'en') {
  if (!text) return text;
  try {
    const data = await getJson(
      `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(from)}&tl=id&dt=t&q=${encodeURIComponent(text)}`
    );
    const out = Array.isArray(data?.[0]) ? data[0].map((part) => part?.[0] ?? '').join('').trim() : '';
    if (out) return out;
  } catch {

    /* coba penerjemah cadangan */}
  const data = await getJson(
    `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(from)}|id`
  );
  const out = String(data?.responseData?.translatedText || '').trim();
  if (Number(data?.responseStatus) !== 200 || !out || /^(MYMEMORY WARNING|QUERY LENGTH LIMIT)/i.test(out)) {
    throw new Error('Penerjemah tidak merespons');
  }
  return out;
}

/* --- susun & kirim pesan (pesan biasa, tanpa embed) --- */

function newsMention(ping) {
  if (!ping || NEWS_MENTION === 'none') return { content: undefined, allowedMentions: { parse: [] } };
  if (/^\d+$/.test(NEWS_MENTION)) return { content: `<@&${NEWS_MENTION}>`, allowedMentions: { roles: [NEWS_MENTION] } };
  return { content: '@everyone', allowedMentions: { parse: ['everyone'] } };
}

const sourceIcon = (link) => {
  try {
    return `https://www.google.com/s2/favicons?domain=${new URL(link).hostname}&sz=128`;
  } catch {
    return undefined;
  }
};

async function buildNewsMessage(item, { ping = true } = {}) {
  let asIs = item.lang === 'id';
  let title = item.title;
  let summary = item.summary;
  if (!asIs) {
    try {
      const translated = await translate(item.title, item.lang);
      summary = item.summary ? await translate(item.summary, item.lang) : '';
      title = translated;
    } catch (err) {
      console.warn(`⚠️ Terjemahan gagal, dikirim dalam bahasa asli: ${explain(err)}`);
      summary = item.summary;
      asIs = true;
    }
  }

  const embed = new EmbedBuilder().
  setColor(Colors.Blurple).
  setAuthor({ name: cut(item.source, 100), iconURL: sourceIcon(item.link) }).
  setTitle(cut(title, 250)).
  setURL(item.link);
  if (summary) embed.setDescription(cut(summary, 900));
  const image = item.image || (await fetchOgImage(item.link));
  if (image) embed.setImage(image);
  embed.setFooter({ text: `${CFG.community} NEWS • ${wib(item.time)}${asIs ? '' : ' • diterjemahkan otomatis'}` });

  const mention = newsMention(ping);
  return { content: mention.content, embeds: [embed], allowedMentions: mention.allowedMentions };
}

async function getNewsChannel() {
  if (!CFG.newsChannelId) throw new Error('NEWS_CHANNEL_ID belum diisi di .env.');
  const channel = await client.channels.fetch(CFG.newsChannelId);
  if (!channel || !channel.isTextBased()) throw new Error('Channel berita tidak valid. Cek NEWS_CHANNEL_ID di .env.');
  return channel;
}

async function checkNewsChannel() {
  try {
    const channel = await getNewsChannel();
    const me = channel.guild.members.me ?? (await channel.guild.members.fetchMe());
    const perms = channel.permissionsFor(me);
    const need = { ViewChannel: 'Lihat Channel', SendMessages: 'Kirim Pesan', EmbedLinks: 'Sematkan Link' };
    const lack = Object.entries(need).filter(([p]) => !perms?.has(PermissionFlagsBits[p])).map(([, n]) => n);
    console.log(lack.length ? `⚠️ Bot tidak punya izin di channel berita: ${lack.join(', ')}` : '📰 Channel berita OK.');
  } catch (err) {
    console.warn(`⚠️ Channel berita bermasalah: ${explain(err)}`);
  }
}

// Berita yang sama sering muncul di beberapa sumber dengan judul mirip. Judul dianggap kembar kalau kata-katanya sangat mirip.
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'has', 'have', 'its', 'will', 'new', 'says', 'after', 'amid', 'over', 'into', 'yang', 'dan', 'untuk', 'dari', 'dengan']);
const titleTokens = (t) => new Set(String(t).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
function sameStory(a, b) {
  if (a.size < 4 || b.size < 4) return false;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter += 1;
  return inter / (a.size + b.size - inter) >= 0.6;
}
const recentTitles = []; // token judul yang sudah dikirim (cukup di memori)
const rememberTitle = (t) => {
  recentTitles.push(titleTokens(t));
  if (recentTitles.length > 300) recentTitles.shift();
};

let newsRunning = false;
async function newsCycle() {
  if (newsRunning) return;
  newsRunning = true;
  try {
    const items = await fetchNews(); // terbaru dulu
    if (!items.length) {
      console.warn('⚠️ Tidak ada sumber berita yang bisa dibaca. Cek internet HP.');
      return;
    }

    // Putaran pertama: sisakan 3 berita terbaru untuk langsung dikirim, sisanya cukup dicatat
    if (!newsState.seeded) {
      const recent = items.filter((it) => Date.now() - it.time <= NEWS_MAX_AGE_MS).slice(0, 3);
      for (const it of items) if (!recent.includes(it)) newsSeen.add(it.id);
      newsState.seeded = true;
      saveNews();
    }

    const unseen = items.filter((it) => !newsSeen.has(it.id));
    const timely = unseen.filter((it) => Date.now() - it.time <= NEWS_MAX_AGE_MS);
    const fresh = [];
    const taken = [];
    for (const it of [...timely].sort((a, b) => a.time - b.time)) {// yang paling awal terbit dipertahankan
      const tk = titleTokens(it.title);
      if (recentTitles.some((r) => sameStory(r, tk)) || taken.some((r) => sameStory(r, tk))) {
        newsSeen.add(it.id); // berita kembar dari sumber lain: lewati
        continue;
      }
      taken.push(tk);
      fresh.push(it);
    }
    fresh.sort((a, b) => b.time - a.time);
    for (const it of unseen) if (!timely.includes(it)) newsSeen.add(it.id); // terlalu lama: lewati
    for (const it of fresh.slice(NEWS_MAX_PER_CYCLE)) newsSeen.add(it.id); // kelebihan jatah: lewati

    const chosen = fresh.slice(0, NEWS_MAX_PER_CYCLE).reverse(); // kirim yang paling lama dulu
    if (!chosen.length) {
      saveNews();
      return;
    }

    const channel = await getNewsChannel();
    for (const [idx, it] of chosen.entries()) {
      try {
        await channel.send(await buildNewsMessage(it));
        newsSeen.add(it.id);
        rememberTitle(it.title);
        saveNews();
        console.log(`📰 Terkirim (${it.source}): ${cut(it.title, 60)}`);
      } catch (err) {
        console.warn(`⚠️ Berita "${cut(it.title, 50)}" belum terkirim, dicoba lagi di putaran berikutnya: ${explain(err)}`);
      }
      if (idx < chosen.length - 1) await sleep(NEWS_DELAY_MS);
    }
    saveNews();
  } catch (err) {
    console.error('Berita otomatis gagal:', explain(err));
  } finally {
    newsRunning = false;
  }
}

async function cmdBerita(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const n = i.options.getInteger('jumlah') ?? 1;
  const channel = await getNewsChannel();

  const items = (await fetchNews()).slice(0, n).reverse();
  if (!items.length) throw new Error('Belum ada berita dari sumber mana pun. Coba lagi nanti.');

  let sent = 0;
  for (const [idx, it] of items.entries()) {
    await channel.send(await buildNewsMessage(it, { ping: false })); // kirim manual: tanpa ping
    newsSeen.add(it.id);
    sent += 1;
    if (idx < items.length - 1) await sleep(NEWS_DELAY_MS);
  }
  saveNews();
  return i.editReply(`✅ ${sent} berita terkirim ke <#${channel.id}> (kirim manual, tanpa ping).`);
}

/* ───────────────────── Jadwal otomatis: backup harian ───────────────────── */

const SCHEDULE_FILE = path.join(DATA_DIR, 'schedule.json');

function parseHHMM(text, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}
const BACKUP_AT = parseHHMM(env.BACKUP_TIME, 3 * 60); // WIB

let scheduleState = {};
try {
  const j = JSON.parse(fs.readFileSync(SCHEDULE_FILE, 'utf8'));
  if (j && typeof j === 'object') scheduleState = j;
} catch {

  /* belum ada */}
function saveSchedule() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${SCHEDULE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(scheduleState, null, 2));
  fs.renameSync(tmp, SCHEDULE_FILE);
}

const attempts = new Map();

// Jalankan job sekali per hari (hitungan WIB) setelah jam yang ditentukan. Kalau bot baru menyala lewat dari jam itu,
// job langsung disusulkan (selama belum lewat batas grace). Gagal diulang tiap menit, maksimal 3 kali per hari.
async function runDaily(key, atMin, graceMin, job) {
  const shifted = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const today = shifted.toISOString().slice(0, 10);
  const mins = shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  if (scheduleState[key] === today || mins < atMin) return;

  if (graceMin !== null && mins > atMin + graceMin) {
    scheduleState[key] = today;
    saveSchedule();
    return;
  }

  const tryKey = `${key}:${today}`;
  try {
    await job();
  } catch (err) {
    const n = (attempts.get(tryKey) || 0) + 1;
    if (attempts.size > 20) attempts.clear();
    attempts.set(tryKey, n);
    console.warn(`⚠️ Jadwal ${key} gagal (percobaan ${n}/3): ${explain(err)}`);
    if (n < 3) return;
    await notifyOwner(`⚠️ ${key === 'backup' ? 'Backup harian' : `Jadwal ${key}`} gagal 3 kali hari ini: ${explain(err)}`);
  }
  scheduleState[key] = today;
  saveSchedule();
}
async function getTextChannel(id, label) {
  const channel = await client.channels.fetch(id);
  if (!channel || !channel.isTextBased()) throw new Error(`Channel tidak valid. Cek ${label} di .env.`);
  return channel;
}

async function sendBackup() {
  const day = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const json = (obj, name) => new AttachmentBuilder(Buffer.from(JSON.stringify(obj, null, 2), 'utf8'), { name: `${name}-${day}.json` });
  const all = Object.values(db);
  const active = all.filter((r) => r.status === 'active').length;
  const payload = {
    content: `🗄️ **Backup data ${CFG.community}**\n${all.length} member tercatat, ${active} aktif • ${wib(Date.now())}\n-# Simpan kedua file ini. Pulihkan satu per satu dengan /restore.`,
    files: [json(db, 'members'), json(pricing, 'pricing')],
    allowedMentions: { parse: [] }
  };
  if (CFG.backupChannelId) await (await getTextChannel(CFG.backupChannelId, 'BACKUP_CHANNEL_ID')).send(payload);
  else await (await client.users.fetch(CFG.ownerId)).send(payload);
}

async function cmdBackup(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  await sendBackup();
  return i.editReply(`✅ Backup terkirim ${CFG.backupChannelId ? `ke <#${CFG.backupChannelId}>` : 'ke DM kamu'}.`);
}

const isMembers = (data) =>
  Boolean(data) && typeof data === 'object' && !Array.isArray(data) &&
  Object.entries(data).every(
    ([id, r]) =>
      /^\d{1,25}$/.test(id) && r && typeof r.plan === 'string' &&
      ['active', 'expired', 'revoked'].includes(r.status) &&
      Number.isFinite(r.startedAt) && Number.isFinite(r.expiresAt)
  );

async function cmdRestore(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const file = i.options.getAttachment('file', true);
  if (file.size > 5 * 1024 * 1024) throw new Error('File terlalu besar untuk file backup.');

  let data;
  try {
    const res = await fetch(file.url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error('unduh gagal');
    data = JSON.parse(await res.text());
  } catch {
    throw new Error('File tidak bisa dibaca. Pastikan itu file backup .json dari bot ini.');
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keepOld = (f) => fs.existsSync(f) && fs.copyFileSync(f, `${f}.sebelum-restore-${Date.now()}`);

  if (isPricing(data)) {
    keepOld(PRICING_FILE);
    pricing = { daily: data.daily, packages: data.packages };
    savePricing();
    return i.editReply(`✅ Harga paket dipulihkan (${offers().length} pilihan).`);
  }
  if (!isMembers(data)) throw new Error('Isi file tidak sesuai format backup bot ini, jadi data tidak dipulihkan.');

  keepOld(DB_FILE);
  for (const key of Object.keys(db)) delete db[key];
  Object.assign(db, data);
  saveDb();
  const active = Object.values(data).filter((r) => r.status === 'active').length;
  return i.editReply(
    `✅ Data dipulihkan: ${Object.keys(data).length} member (${active} aktif). Role di Discord tidak ditambah otomatis; member yang sudah habis akan dicabut rolenya di pengecekan berikutnya.`
  );
}

let scheduleBusy = false;
async function scheduleTick() {
  if (scheduleBusy) return;
  scheduleBusy = true;
  try {
    await runDaily('backup', BACKUP_AT, null, sendBackup);
  } catch (err) {
    console.error('Jadwal otomatis gagal:', explain(err));
  } finally {
    scheduleBusy = false;
  }
}

/* ───────────────────────── Daftar command ───────────────────────── */

/* ───────────────────────── Screener otomatis ───────────────────────── */

const SCREENER_CHANNEL_ID = (env.SCREENER_CHANNEL_ID || '').trim();
const otak = otakLib.create({ env, dataDir: DATA_DIR });
const screener = screenerLib.create({
  env,
  dataDir: DATA_DIR,
  brain: otak,
  send: async (payload) => {
    if (SCREENER_CHANNEL_ID) return (await getTextChannel(SCREENER_CHANNEL_ID, 'SCREENER_CHANNEL_ID')).send(payload);
    return (await client.users.fetch(CFG.ownerId)).send(payload); // belum diisi → kirim ke DM owner
  }
});

const ago = (t) => (t ? `${Math.round((Date.now() - t) / 60_000)} menit lalu` : 'belum pernah');

async function cmdOtak(i) {
  const sub = i.options.getSubcommand();
  if (sub === 'ajar') {
    const n = otak.ajar(i.options.getString('aturan', true));
    return i.reply(ephemeral(`🧠 Aturan #${n} disimpan. Gemini akan memakainya di penilaian berikutnya.${otak.active ? '' : '\n⚠️ GEMINI_API_KEY belum diisi di .env.'}`));
  }
  if (sub === 'hapus') {
    return i.reply(ephemeral(otak.hapus(i.options.getInteger('nomor', true)) ? '🗑️ Aturan dihapus.' : 'Nomor tidak ada.'));
  }
  const r = otak.rules();
  return i.reply(ephemeral(r.length ? `🧠 **Aturan yang sudah diajarkan:**\n${r.map((x, n) => `${n + 1}. ${x}`).join('\n')}`.slice(0, 1900) : 'Belum ada aturan. Ajari dengan /otak ajar.'));
}

async function cmdScreener(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = i.options.getSubcommand();
  if (sub === 'on' || sub === 'off') {
    screener.setOn(sub === 'on');
    return i.editReply(sub === 'on' ? '✅ Screener dinyalakan.' : '⏸️ Screener dijeda (bot tetap hidup).');
  }
  if (sub === 'scan') {
    const r = await screener.scanOnce({ post: false });
    const top = r.top.map((f) => `• ${f.sym} ${f.tf} ${f.a.dir} skor ${f.a.score.toFixed(1)}`).join('\n') || 'Tidak ada data.';
    return i.editReply(`🔎 Dipindai ${r.scanned} koin (belum dikirim ke channel). Teratas:\n${top}`);
  }
  const s = screener.status();
  return i.editReply([
    `**Screener:** ${s.on ? '🟢 Hidup' : '⏸️ Dijeda'}${s.running ? '' : ' (belum mulai)'}`,
    `TF: ${s.cfg.tfs.join(', ')} • tiap ${s.cfg.everyMs / 60_000} menit • skor minimal ${s.cfg.minScore}`,
    `Putaran: ${s.cycles} • terkirim: ${s.posted} • scan terakhir: ${ago(s.lastScan)}`,
    `Tujuan: ${SCREENER_CHANNEL_ID ? `<#${SCREENER_CHANNEL_ID}>` : 'DM kamu (isi SCREENER_CHANNEL_ID di .env untuk channel)'}`,
    `Gemini: ${otak.active ? `aktif (${otak.model}), ${otak.rules().length} aturan${s.cfg.geminiFilter ? ', mode FILTER' : ', mode saran'}` : 'belum ada GEMINI_API_KEY'}`,
    s.skipped.length ? `Dilewati Gemini: ${s.skipped.join(' | ')}` : '',
    s.lastErr ? `⚠️ Error terakhir: ${s.lastErr}` : '',
    s.lastTop.length ? `Teratas terakhir: ${s.lastTop.join(' | ')}` : ''
  ].filter(Boolean).join('\n'));
}

async function cmdRiset(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const r = await riset(i.options.getString('koin', true), { env, aturan: otak.rules() });
  const embed = new EmbedBuilder()
    .setTitle(`🔬 Riset ${r.nama} (${r.sym})`.slice(0, 250))
    .setDescription(r.teks.slice(0, 4000))
    .setColor(Colors.Blue)
    .setFooter({ text: 'Bukan sinyal • cek sumbernya sendiri' });
  const files = [];
  try { // foto chart CoinGlass ikut ditempel
    const c = sites.coinglassChart(r.sym);
    files.push(new AttachmentBuilder(await web.foto(c.url, { pre: c.pre, clip: c.clip }), { name: 'coinglass.png' }));
    embed.setImage('attachment://coinglass.png');
  } catch (e) { console.warn('Foto CoinGlass gagal:', e.message); }
  if (r.llama) {
    try { files.push(new AttachmentBuilder(await web.foto(r.llama, { wait: 9000, h: 1080 }), { name: 'defillama.png' })); }
    catch (e) { console.warn('Foto DefiLlama gagal:', e.message); }
  }
  const catatan = `Terbaca: ${r.terbaca.join(', ') || '-'}\nGagal/tidak ada: ${r.gagal.join(', ') || '-'}\n`;
  return i.editReply({ content: (catatan + r.sumber.join('\n')).slice(0, 1900), embeds: [embed], files, allowedMentions: { parse: [] } });
}

/* ───────────────────────── Browser (web) ───────────────────────── */

async function cmdWeb(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = i.options.getSubcommand();
  if (sub === 'foto') {
    let u = i.options.getString('url', true).trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    const cari = i.options.getString('cari');
    const klik = (i.options.getString('klik') || '').split(',').map((x) => x.trim()).filter(Boolean);
    const r = sites.custom(u, { anchor: cari || '', clicks: klik });
    const png = await web.foto(r.url, { pre: r.pre, clip: r.clip, y: i.options.getInteger('y') ?? 0, h: i.options.getInteger('tinggi') ?? 1080 });
    return i.editReply({ content: `📸 ${u}`.slice(0, 1900), files: [new AttachmentBuilder(png, { name: 'halaman.png' })] });
  }
  if (sub === 'cari') {
    const kata = i.options.getString('kata', true);
    const hasil = await web.cari(kata);
    if (!hasil.length) return i.editReply('Tidak ada hasil (atau pencarian diblokir). Coba kata lain.');
    const desc = hasil.map((h, n) => `**${n + 1}. ${h.judul.slice(0, 100)}**\n${h.url}`).join('\n\n').slice(0, 3900);
    return i.editReply({ embeds: [new EmbedBuilder().setTitle(`🔎 ${kata}`.slice(0, 250)).setDescription(desc).setColor(Colors.Blue)] });
  }
  let url = i.options.getString('url', true).trim();
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  const d = await web.bukaHalaman(url);
  const teks = web.bersih(d.text);
  const embed = new EmbedBuilder()
    .setTitle((d.title || url).slice(0, 250))
    .setDescription((teks.slice(0, 3500) || '(halaman tanpa teks)') + (teks.length > 3500 ? '\n…(lengkapnya di file)' : ''))
    .setColor(Colors.Blue);
  if (/^https?:\/\//.test(d.url || '')) embed.setURL(d.url);
  const payload = { embeds: [embed] };
  if (teks.length > 3500) payload.files = [new AttachmentBuilder(Buffer.from(teks.slice(0, 200_000), 'utf8'), { name: 'halaman.txt' })];
  return i.editReply(payload);
}

const commands = [
  new SlashCommandBuilder().setName('bayar').setDescription('Beli atau perpanjang membership')
    .addSubcommand((s) => s.setName('bukti').setDescription('Kirim bukti transfer')
      .addIntegerOption((o) => o.setName('paket').setDescription('Paket yang dibayar').setRequired(true).setAutocomplete(true))
      .addAttachmentOption((o) => o.setName('bukti').setDescription('Foto bukti transfer').setRequired(true))),
  new SlashCommandBuilder().setName('paket').setDescription('Atur harga membership (owner)')
    .addSubcommand((s) => s.setName('atur').setDescription('Tambah, ubah, atau hapus paket')
      .addIntegerOption((o) => o.setName('hari').setDescription('Durasi dalam hari (1 = harian)').setRequired(true).setMinValue(1).setMaxValue(3650))
      .addIntegerOption((o) => o.setName('harga').setDescription('Harga rupiah, 0 = hapus').setRequired(true).setMinValue(0).setMaxValue(1_000_000_000))),
  new SlashCommandBuilder().setName('member').setDescription('Kelola membership')
    .addSubcommand((s) => s.setName('tambah').setDescription('Aktifkan atau perpanjang membership')
      .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true))
      .addIntegerOption((o) => o.setName('hari').setDescription('Durasi dalam hari').setMinValue(1).setMaxValue(3650).setRequired(true))
      .addStringOption((o) => o.setName('paket').setDescription('Nama paket, contoh: Gold').setMaxLength(32)))
    .addSubcommand((s) => s.setName('cabut').setDescription('Cabut membership sekarang juga')
      .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand((s) => s.setName('cek').setDescription('Cek status membership')
      .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand((s) => s.setName('list').setDescription('Daftar member aktif')),
  new SlashCommandBuilder().setName('berita').setDescription('Kirim berita crypto terbaru ke channel berita sekarang')
    .addIntegerOption((o) => o.setName('jumlah').setDescription('1-5 (default 1)').setMinValue(1).setMaxValue(5)),
  new SlashCommandBuilder().setName('screener').setDescription('Screener koin otomatis (khusus owner)')
    .addSubcommand((s) => s.setName('status').setDescription('Lihat status screener'))
    .addSubcommand((s) => s.setName('scan').setDescription('Pindai sekarang, tampilkan 5 teratas (tidak dikirim ke channel)'))
    .addSubcommand((s) => s.setName('on').setDescription('Nyalakan screener'))
    .addSubcommand((s) => s.setName('off').setDescription('Jeda screener')),
  new SlashCommandBuilder().setName('riset').setDescription('Riset koin: baca berita & data (khusus owner)')
    .addStringOption((o) => o.setName('koin').setDescription('Simbol, contoh: SOL').setRequired(true).setMaxLength(20)),
  new SlashCommandBuilder().setName('otak').setDescription('Ajari otak Gemini (khusus owner)')
    .addSubcommand((s) => s.setName('ajar').setDescription('Tambah aturan/pelajaran baru')
      .addStringOption((o) => o.setName('aturan').setDescription('Contoh: Jangan LONG kalau funding di atas 0.05%').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('lihat').setDescription('Lihat semua aturan'))
    .addSubcommand((s) => s.setName('hapus').setDescription('Hapus aturan')
      .addIntegerOption((o) => o.setName('nomor').setDescription('Nomor aturan').setRequired(true).setMinValue(1))),
  new SlashCommandBuilder().setName('web').setDescription('Browser di aplikasi: buka web / cari info (khusus owner)')
    .addSubcommand((s) => s.setName('buka').setDescription('Buka halaman dan ambil teksnya')
      .addStringOption((o) => o.setName('url').setDescription('Alamat web, contoh: https://coinmarketcap.com').setRequired(true).setMaxLength(500)))
    .addSubcommand((s) => s.setName('foto').setDescription('Screenshot halaman web (contoh: CoinGlass)')
      .addStringOption((o) => o.setName('url').setDescription('Alamat web, contoh: https://www.coinglass.com/currencies/BTC').setRequired(true).setMaxLength(500))
      .addStringOption((o) => o.setName('cari').setDescription('Judul bagian yang difoto, contoh: Price Chart (otomatis potong sampai grafiknya)').setMaxLength(80))
      .addStringOption((o) => o.setName('klik').setDescription('Tombol yang diklik dulu, pisah koma, contoh: 7D,Futures').setMaxLength(100))
      .addIntegerOption((o) => o.setName('y').setDescription('Mulai dari piksel ke-berapa dari atas (default 0)').setMinValue(0).setMaxValue(2000))
      .addIntegerOption((o) => o.setName('tinggi').setDescription('Tinggi potongan, 200-2160 (default 1080 = layar laptop)').setMinValue(200).setMaxValue(2160)))
    .addSubcommand((s) => s.setName('cari').setDescription('Cari di internet')
      .addStringOption((o) => o.setName('kata').setDescription('Kata kunci').setRequired(true).setMaxLength(200))),
  new SlashCommandBuilder().setName('backup').setDescription('Kirim backup data sekarang (khusus owner)'),
  new SlashCommandBuilder().setName('restore').setDescription('Pulihkan data dari file backup (khusus owner)')
    .addAttachmentOption((o) => o.setName('file').setDescription('File members-....json atau pricing-....json').setRequired(true))
];

const HANDLERS = {
  bayar: payBukti,
  paket: cmdPaket,
  member: memberRouter,
  berita: cmdBerita,
  web: cmdWeb,
  riset: cmdRiset,
  screener: cmdScreener,
  otak: cmdOtak,
  backup: cmdBackup,
  restore: cmdRestore
};

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(CFG.token);
  await rest.put(Routes.applicationGuildCommands(CFG.clientId, CFG.guildId), { body: commands.map((c) => c.toJSON()) });
  console.log(`✅ ${commands.length} slash command terdaftar di server.`);
}

/* ───────────────────────── Event handler ───────────────────────── */

const PUBLIC = new Set(['bayar']); // boleh dipakai siapa saja di server
const OWNER_ONLY = new Set(['paket', 'backup', 'restore', 'web', 'screener', 'otak', 'riset']);

function isAllowed(i) {
  if (i.user.id === CFG.ownerId) return true;
  if (i.guildId !== CFG.guildId) return false;
  if (PUBLIC.has(i.commandName)) return true;
  if (OWNER_ONLY.has(i.commandName)) return false;
  const roles = i.member?.roles;
  const has = (id) => (Array.isArray(roles) ? roles.includes(id) : Boolean(roles?.cache?.has(id)));
  return CFG.allowedRoleIds.some(has);
}

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isAutocomplete()) {
      await i.respond(offers().slice(0, 25).map((o) => ({ name: `${o.days} hari - ${rupiah(o.price)}`, value: o.days })));
      return;
    }
    if (i.isButton()) {
      if (i.customId.startsWith('byr:')) await handlePayButton(i);
      return;
    }
    if (!i.isChatInputCommand()) return;
    if (!isAllowed(i)) {
      await i.reply(ephemeral('⛔ Kamu tidak punya akses ke command ini.'));
      return;
    }
    await HANDLERS[i.commandName]?.(i);
  } catch (err) {
    console.error(`Error di ${i.commandName || i.customId}:`, err);
    if (i.isAutocomplete()) return;
    const content = `❌ ${explain(err)}`;
    if (i.deferred || i.replied) await i.editReply({ content, embeds: [] }).catch(() => {});
    else await i.reply(ephemeral(content)).catch(() => {});
  }
});

async function selfCheck() {
  if (!client.guilds.cache.has(CFG.guildId)) {
    console.warn('⚠️ Bot belum ada di server GUILD_ID. Invite dulu lewat link ini:');
    console.warn(`   ${INVITE_URL}`);
    return;
  }
  const guild = await getGuild();
  const role = await guild.roles.fetch(CFG.roleId).catch(() => null);
  if (!role) {
    console.warn('⚠️ MEMBER_ROLE_ID tidak ketemu di server. Cek lagi ID role-nya.');
    return;
  }
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) console.warn('⚠️ Bot belum punya izin "Manage Roles".');
  if (me.roles.highest.comparePositionTo(role) <= 0) {
    console.warn('⚠️ Role bot harus DI ATAS role member (Server Settings → Roles → geser role bot ke atas).');
  }
}

client.once(Events.ClientReady, async (c) => {
  console.log(`🤖 Online sebagai ${c.user.tag}`);
  try {
    await selfCheck();
  } catch (err) {
    console.warn('⚠️ Cek konfigurasi gagal:', explain(err));
  }
  await sweep();
  setInterval(sweep, SWEEP_EVERY_MS);

  if (CFG.newsChannelId) {
    console.log(`📰 Berita otomatis aktif (cek tiap ${NEWS_INTERVAL_MS / 60_000} menit, maks ${NEWS_MAX_PER_CYCLE} berita per cek).`);
    await checkNewsChannel();
    setInterval(newsCycle, NEWS_INTERVAL_MS);
    newsCycle();
  } else {
    console.log('📰 Berita mati: NEWS_CHANNEL_ID belum diisi.');
  }

  setInterval(scheduleTick, 60_000);
  scheduleTick();

  screener.start();
  console.log('🔎 Screener otomatis aktif (cek /screener status).');
});

process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log('\n👋 Bot dimatikan.');
    client.destroy();
    process.exit(0);
  });
}

/* ───────────────────────── Start ───────────────────────── */

async function main() {
  try {
    await registerCommands();
  } catch (err) {
    console.warn(`⚠️ Gagal daftar slash command: ${explain(err)}`);
    console.warn('   Pastikan CLIENT_ID & GUILD_ID benar dan bot sudah di-invite (scope: bot + applications.commands).');
  }
  await client.login(CFG.token);
}

main().catch((err) => {
  console.error('❌ Bot gagal start:', explain(err));
  process.exit(1);
});
