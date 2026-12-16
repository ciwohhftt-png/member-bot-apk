# Member Bot APK — serah terima untuk AI/developer lain

Pemilik: pengguna Android + Termux, bahasa Indonesia santai. Jawab dan beri perintah dalam bahasa Indonesia, perintah siap tempel dalam satu kotak, langkah pendek.

## Apa ini
Bot Discord (discord.js v14, Node) yang berjalan DI DALAM aplikasi Android lewat nodejs-mobile (v18.20.4, arm64). APK dibangun GitHub Actions dari Termux. Repo GitHub privat `ciwohhftt-png/member-bot-apk`, folder di Termux `~/member-bot-apk`.

## Struktur
- `app/` Android: `MainActivity` (isi .env, start/stop, log, tombol Buka Browser), `BotService` (foreground service proses `:bot`; ekstrak bot, jalankan WebBridge lalu Node), `BrowserActivity` (browser untuk login manual; cookie dipakai bot), `WebBridge.java` (WebView tanpa tampilan + server HTTP lokal 127.0.0.1, kunci di `files/web.json`; rute `/open` baca teks+link, `/shot` screenshot + JS data), `cpp/bridge.cpp`.
- `bot/main.js` pembungkus log; memuat `index.js`. JANGAN ditimpa. Karena itu `index.js` memakai kondisi login `require.main === module || require.main.filename == main.js`; jangan dihapus (kalau dihapus, bot keluar diam-diam kode 0).
- `bot/index.js` bot utama (slash command, membership, pembayaran, dll). `payments.js`, `util.js`, `chart.js`, `otak.js` (aturan gaya tulis dari owner), `riset.js` (perintah /riset).
- `bot/saluran.js` AGEN RISET tiga saluran Discord (riset, onchain, alpha). `bot/sites.js` JavaScript yang dijalankan di dalam halaman (daftar "blok" halaman, gulir, potong foto, klik rentang waktu). `bot/web.js` klien ke WebBridge (`ambil`, `cari` lewat DuckDuckGo).
- `tools/fix-regex.js` dijalankan saat build; `.github/workflows/apk.yml` build.

## Batasan teknis (penting)
- Node mobile TANPA ICU: tidak ada `Intl`, tidak ada regex `\p{..}`.
- `app/debug.keystore` jangan diganti (supaya APK baru menimpa yang lama tanpa hapus data). Tidak ikut di zip ini; ada di repo.
- `.env` dan `data/` ada di penyimpanan aplikasi di HP, tidak di repo. Jangan pernah minta atau menampilkan token/API key; kalau terkirim, suruh reset. (Kunci Gemini pernah terlihat di screenshot: owner sudah disuruh membuatnya ulang.)
- Shell Linux sandbox tidak bisa membuka situs asli; uji dengan halaman buatan + Chromium (Playwright). Hasil di situs asli hanya terlihat dari HP owner.
- Jangan menyuruh `cp ~/crypto-member-bot/index.js bot/` mentah: menimpa sambungan APK.
- Nama file untuk dikirim ke owner: hanya huruf/angka/spasi/`. _ -`. Selalu kirim file ke owner SEBELUM menyuruh memasangnya.

## Agen riset (`saluran.js`) — keputusan terbaru (15 Des 2026)
Permintaan owner: bot "berpikir sendiri", bukan template; boleh mencari sumber di luar daftar; satu laporan boleh menggabungkan beberapa sumber per koin; foto harus jelas, tidak asal, bisa lebih dari satu dan cocok dengan isi; deskripsi jelas; Nansen dihapus (Cloudflare memblokir bot). Semua otomatis.
- Gemini (REST `generateContent`, function calling). Model default `gemini-3.5-flash-lite` (env `AGEN_MODEL` atau `GEMINI_MODEL`). Gemini 3 mewajibkan `thoughtSignature` dikembalikan: isi pesan model ditambahkan ke riwayat APA ADANYA.
- Alat agen: `cari`, `buka(url, rentang?)` (teks + daftar blok + tautan), `potret(halaman, blok, keterangan)` (foto satu blok + teks yang benar-benar ada di foto), `lapor(judul, isi, foto[1-4], koin, perkembangan?)`, `selesai`.
- Pagar kode: (1) setiap angka "data" di judul/isi/keterangan harus muncul di teks blok yang difoto (`cekAngka`); (2) pemeriksa Gemini kedua menilai tiap foto (kosong/loading/salah koin) dan tulisannya sebelum kirim; (3) blokir URL lokal/email/akun/pengaturan (`urlAman`) karena browser menyimpan login owner; (4) halaman web diperlakukan sebagai DATA (anti prompt injection), tautan dibuang dari tulisan agen, `allowedMentions` kosong; (5) tidak mengulang laporan 12 jam kecuali ada `perkembangan`; (6) maks 2 laporan per putaran.
- Kuota gratis Gemini kecil: jeda `AGEN_JEDA_MS` (8000), batas `SALURAN_MAKS_HARI` (400), retry 429. Satu putaran per saluran ± 15–20 permintaan; `SALURAN_JAM` (default 4).
- Env: `CHANNEL_RISET_ID`, `CHANNEL_ONCHAIN_ID`, `CHANNEL_ALPHA_ID`, `DEBANK_WALLETS`, `SALURAN_LANGKAH`.
- Perintah: `/saluran status|kirim <nama> [topik]|cek <url>|on|off`.
- Sumber awal yang disarankan di prompt (agen bebas pakai yang lain): Coinglass, DefiLlama, Token Terminal (halaman grafik/legenda, bukan tabel), Arkham, CoinGecko, Lookonchain, DexScreener, DeBank, Bubblemaps.

## Status pengujian
Lolos: `node --check` semua file; seluruh bot dimuat dan perintah terdaftar; uji agen dengan Gemini palsu + Chromium (foto per blok, angka karangan ditolak, foto tidak cocok ditolak, tidak mengulang, URL berbahaya diblokir, 429, batas harian). BELUM teruji: situs asli, Gemini asli, build Android asli. Hal pertama yang harus dicek di HP: `/saluran cek <url>` untuk Token Terminal dan Arkham, lalu `/saluran kirim alpha`.

## Build dan pasang (dari Termux)
```bash
cd ~/member-bot-apk && git add . && git commit -m "update" && git push && sleep 15 &&
ID=$(gh run list -L1 --json databaseId -q '.[0].databaseId') && gh run watch $ID --exit-status &&
rm -rf ~/storage/downloads/apk && gh run download $ID -n member-bot-apk -D ~/storage/downloads/apk &&
termux-open ~/storage/downloads/apk/app-debug.apk
```
Build gagal: `gh run view --log-failed | tail -40`.

## Perbaikan 15 Des 2026 (sore)
- Bug "0 laporan": Gemini memanggil `selesai` setelah memotret tanpa pernah memanggil `lapor`. Sekarang `selesai` ditolak maksimal 2 kali kalau sudah ada foto (atau owner memberi topik) tetapi belum ada laporan; jejak mencatat `selesai ditolak: belum ada laporan`. Prompt langkah 6-7 diperjelas.
- Otomatis: jadwal per saluran disimpan di `saluran.json` (`jadwal`), dicek tiap 10 menit, tahan restart aplikasi. Kalau putaran gagal (kuota, jaringan), dicoba lagi ± 1 jam kemudian (bukan menunggu `SALURAN_JAM` penuh) dan owner dikabari lewat `notifyOwner` (channel log atau DM).
- Foto: `bot/png.js` (tanpa dependensi) membuang tepi kosong dan menolak foto polos; `sites.js` `potretBlok` memangkas bagian bawah blok yang kosong, batas tinggi 1300 px CSS, menandai `atas`/`bawah` kalau terpotong tepi layar; `gulirBlok` juga menggulir kotak gulir di dalam halaman. Pemeriksa Gemini kini menolak foto terpotong, buram, atau sebagian besar kosong.
- Teruji di Chromium + Gemini palsu. BELUM teruji di HP: penyebab foto buram (diduga tile WebView belum dirender ulang setelah skala diubah) tidak bisa dipastikan dari sandbox. Kalau masih buram, minta hasil `/saluran cek <url>` (cek.png) dan log.

## Perbaikan 16 Des 2026
- Foto melar ke samping: dari f1.png terukur ikon bulat jadi oval ±2,5x lebar/tinggi, jadi bitmap dari WebView memang tidak proporsional. `gulirBlok` (sites.js) menaruh kotak penanda 8x8 magenta di margin kiri-atas bagian yang difoto; `png.rapikan` mengukur bentuknya (k = lebar/tinggi), menghapus penanda, lalu meluruskan gambar (tarik tinggi kalau k>1) dan membatasi sisi terpanjang 2000 px. Teruji di Chromium dengan tarikan simulasi 2,6x. `/saluran cek <url>` kini menampilkan ukuran penanda dan k. Penyebab asli di sisi Java belum diketahui; kalau k selalu ≠ 1 di HP, itu petunjuk untuk WebBridge.java.
- Foto "tanpa batas": tepi kosong dibuang, tinggi blok maksimal 1300 px CSS, sisi terpanjang foto 2000 px.
- Agen berhenti diam-diam: kasus buka halaman lalu `selesai` tanpa `potret` kini ditolak 1x (dengan foto atau topik: 2x).
- Kerja terus: `SALURAN_JEDA_MENIT` (default 20) menggantikan `SALURAN_JAM`. Putaran bergilir antar saluran tanpa henti; jarak per saluran otomatis melebar kalau kuota (jumlah kunci x `SALURAN_MAKS_HARI` per kunci) tidak cukup, supaya kiriman tersebar seharian. Fokus tiap putaran berganti (daftar `FOKUS` di saluran.js).
- Banyak kunci Gemini: `GEMINI_API_KEY` boleh berisi beberapa kunci dipisah koma/spasi/baris baru, atau `GEMINI_API_KEYS`, atau `GEMINI_API_KEY_2`, `_3`, dst. Dipakai bergantian; kuota harian atau limit menit satu kunci hanya melewati kunci itu. Pemakaian per kunci disimpan (hash 8 karakter, bukan kuncinya). Owner dikabari sekali per hari kalau semua kunci habis.
- Langkah agen default 18 (`SALURAN_LANGKAH`).

## Agen spesialis (16 Des 2026)
- `bot/agen.js` berisi 11 agen, masing-masing dengan peran, keahlian (cara menilai), sumber utama, dan fokus bergilir sendiri: riset = fundamental, pendanaan, berita, stablecoin; onchain = arus-bursa, entitas, whale, holder; alpha = alpha, dex-radar, tindak-lanjut. Menambah agen = menambah satu entri di sana (maks 25 karena batas pilihan Discord).
- Tiap agen mengirim ke channel saluran induknya (`CHANNEL_RISET_ID`, `CHANNEL_ONCHAIN_ID`, `CHANNEL_ALPHA_ID`); mau channel sendiri per agen: `CHANNEL_<ID>_ID` (mis. `CHANNEL_ARUS_BURSA_ID`, `CHANNEL_DEX_RADAR_ID`). `AGEN_AKTIF=fundamental,whale,alpha` menyalakan sebagian saja. Nama agen tampil di embed (author).
- Penjadwalan per agen (bukan per saluran), bergilir tanpa henti satu per satu karena browser di aplikasi cuma satu. Jarak per agen dihitung otomatis dari jumlah kunci dan kuota supaya kiriman tersebar seharian (batas bawah `SALURAN_JEDA_MENIT`, default 20).
- Agen di saluran yang sama saling melihat daftar "sudah dilaporkan" dan tidak melaporkan koin yang sama dalam 12 jam kecuali ada perkembangan (agen `tindak-lanjut` memang untuk itu).
- `/saluran kirim` menerima id agen atau nama saluran (agen yang paling lama menganggur di saluran itu). `/saluran status` menampilkan semua agen, channel, dan laporan masing-masing.
- Kegagalan: owner dikabari maksimal sekali per jam; dua agen gagal beruntun menghentikan putaran sampai cek berikutnya (2 menit).
- File diubah sejak member-bot-lengkap.zip: bot/saluran.js, bot/agen.js (baru), bot/sites.js, bot/png.js (baru), bot/index.js.

## Ringkasan Pasar `/brief` (16 Des 2026)
Jalur sederhana dan stabil di samping agen riset: `bot/brief.js`. Tanpa browser/foto: ambil data API gratis (CoinPaprika, CoinGecko, alternative.me Fear & Greed, DefiLlama stablecoin + fee, Bybit funding/OI) dan berita RSS yang sudah dibaca bot (dikelompokkan per kejadian: berapa media memuatnya). Cek silang mesin: harga BTC/ETH di 2 sumber (selisih >2% ditandai), berita ≥2 media.
- Gemini menulis JSON (intinya, suasana, 3-4 sorotan: kejadian/artinya/pantau, berita, risiko) dari BAHAN saja. Pagar: tiap angka harus ada di BAHAN (`cekAngka`); 2x salah → versi cadangan tanpa AI (isi tetap dari data), jadi pesan selalu terkirim. Tanpa kunci Gemini pun jalan (cadangan).
- Kurang dari 3 sumber terbaca → tidak dikirim, owner dikabari.
- Env: `BRIEF_CHANNEL_ID` (wajib untuk otomatis), `BRIEF_JAM` (jam WIB, default `7,19`), `BRIEF_MODEL` (opsional). Perintah: `/brief tujuan:saya|channel` (owner).
- Batasan: Bybit/CoinGecko/DefiLlama tidak bisa dijangkau dari sandbox, jadi bentuk JSON-nya dari dokumentasi (diuji dengan data tiruan); yang gagal dibaca dilewati dan ditulis di footer. Cek pertama di HP: `/brief` (lihat dulu), perhatikan footer "tidak terbaca".
