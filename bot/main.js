const fs = require('fs'), path = require('path'), util = require('util');
const LOG = path.join(__dirname, '..', 'bot.log');
const tulis = (...a) => fs.appendFileSync(LOG, util.format(...a) + '\n');
console.log = console.info = console.warn = console.error = tulis;
process.on('uncaughtException', e => tulis('ERROR', e.stack || e));
process.on('unhandledRejection', e => tulis('REJECT', (e && e.stack) || e));
process.on('exit', c => tulis('Bot keluar, kode', c));
tulis('4. main.js jalan, Node', process.version);
fetch('https://discord.com/api/v10/gateway')
  .then(r => tulis('5. Koneksi Discord:', r.status))
  .catch(e => tulis('5. Koneksi Discord GAGAL:', e.message, e.cause && e.cause.message));
process.chdir(__dirname);
try { require('./index.js'); tulis('6. index.js kebaca, nunggu login...'); }
catch (e) { tulis('index.js ERROR:', e.stack); }
