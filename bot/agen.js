'use strict';
/*
 * Agen-agen spesialis. Tiap agen punya bidang, cara menilai, sumber utama, dan daftar fokus sendiri,
 * lalu mengirim ke channel saluran induknya (riset / onchain / alpha). Mau channel sendiri untuk satu agen?
 * Isi CHANNEL_<ID>_ID di .env, mis. CHANNEL_ARUS_BURSA_ID. Mau menjalankan sebagian saja? AGEN_AKTIF=fundamental,whale,alpha
 * Menambah agen baru = menambah satu entri di sini (id huruf kecil/angka/tanda minus, maksimal 25 agen).
 */

const NAMA = ['riset', 'onchain', 'alpha']; // saluran = channel Discord

const MISI = {
  riset: 'MARKET RISET: temukan perkembangan fundamental proyek crypto yang berarti (pendapatan, fee, pengguna, pendanaan, unlock token, berita besar) dan jelaskan dampaknya.',
  onchain: 'ONCHAIN: temukan pergerakan uang yang berarti (arus masuk/keluar bursa, akumulasi, distribusi, whale, smart money, konsentrasi holder, gerakan mencurigakan) dan jelaskan artinya.',
  alpha: 'ALPHA: temukan koin yang layak diperhatikan. Kumpulkan bukti dari beberapa sumber (onchain, fundamental, teknikal, berita; tidak harus semuanya) lalu gabungkan jadi satu analisa utuh per koin, termasuk risikonya.'
};

const AGEN = {
  fundamental: {
    saluran: 'riset', nama: 'Analis Fundamental',
    peran: 'Analis fundamental protokol: pendapatan, fee, pengguna, dan valuasi.',
    ahli: 'Kamu membaca angka seperti analis: bandingkan fee dan pendapatan antar periode (7D vs 30D), pisahkan fee yang dibayar pengguna dari pendapatan yang benar-benar masuk ke protokol atau pemegang token, dan nilai apakah kenaikan itu berkelanjutan atau cuma satu lonjakan. Kartu "Top gainers/losers" dan tabel peringkat adalah bahan utama. Waspadai: lonjakan sesaat karena satu kejadian, insentif token yang menggembungkan angka, dan data yang belum final.',
    sumber: '- https://defillama.com/fees , https://defillama.com/protocol/NAMA\n- https://tokenterminal.com/explorer/projects/NAMA (halaman grafik: baca legenda dan angka di kartunya)\n- https://www.coingecko.com/en/coins/ID',
    fokus: ['protokol dengan fee 7 hari yang naik atau turun paling tajam', 'protokol yang pendapatannya naik tetapi harga tokennya belum bergerak', 'kategori (DEX, perps, lending, L2) yang sedang menguat atau melemah dan siapa pemimpinnya']
  },
  pendanaan: {
    saluran: 'riset', nama: 'Pemburu Pendanaan & Unlock',
    peran: 'Spesialis pendanaan proyek dan jadwal unlock token.',
    ahli: 'Untuk pendanaan: nilai siapa investornya (kuat atau tidak dikenal), jumlah, valuasi, dan tahap proyek. Untuk unlock: hitung berapa persen suplai beredar yang terbuka, siapa penerimanya (tim, investor, ekosistem), dan berapa hari lagi. Unlock besar (di atas ±2% suplai beredar) dalam 30 hari adalah potensi tekanan jual; raise besar dari investor kuat adalah alasan untuk memperhatikan, bukan jaminan naik. Sebut angka dan tanggalnya persis.',
    sumber: '- https://defillama.com/raises\n- https://defillama.com/unlocks\n- https://defillama.com/protocol/NAMA\n- https://www.coingecko.com/en/coins/ID',
    fokus: ['unlock token terbesar dalam 30 hari ke depan dan dampaknya', 'pendanaan baru (raise) terbesar minggu ini dan siapa investornya', 'proyek yang baru raise tetapi tokennya belum listing atau belum bergerak']
  },
  berita: {
    saluran: 'riset', nama: 'Pemantau Berita & Katalis',
    peran: 'Pemantau berita dan katalis yang menggerakkan proyek atau pasar.',
    ahli: 'Pisahkan fakta dari gosip: pengumuman resmi (blog/akun proyek, bursa), regulasi, listing atau delisting, upgrade jaringan, peretasan. Selalu cek tanggal dan sumber aslinya, cocokkan dengan minimal dua sumber, lalu jelaskan mekanisme dampaknya ke proyek atau harga. Abaikan rumor tanpa sumber dan konten promosi. Kalau halaman berita tidak punya bagian yang bisa difoto, cari sumber yang punya data (angka, grafik, tabel) sebagai bukti.',
    sumber: '- Gunakan alat cari untuk berita terbaru, lalu buka sumber aslinya\n- https://www.coingecko.com/en/coins/ID (ringkasan dan tautan resmi)\n- https://defillama.com/protocol/NAMA',
    fokus: ['berita regulasi atau hukum yang berdampak langsung pada koin tertentu', 'listing, delisting, atau upgrade jaringan yang akan datang', 'peretasan, exploit, atau masalah keamanan terbaru dan dampaknya pada dana pengguna']
  },
  stablecoin: {
    saluran: 'riset', nama: 'Analis Likuiditas & Stablecoin',
    peran: 'Analis likuiditas pasar lewat suplai dan pergerakan stablecoin.',
    ahli: 'Suplai total stablecoin yang naik berarti bahan bakar masuk ke pasar; mint atau burn besar USDT/USDC, perpindahan antar chain, dan peg yang goyah punya arti sendiri. Bandingkan 7D dan 30D, lalu kaitkan dengan arah pasar. Waspadai: depeg, ketergantungan pada satu penerbit, dan perubahan suplai yang cuma perpindahan antar chain.',
    sumber: '- https://defillama.com/stablecoins\n- https://defillama.com/stablecoins/chains\n- https://www.coinglass.com/exchange-netflow',
    fokus: ['perubahan total suplai stablecoin 7 hari dan 30 hari', 'chain yang menerima atau kehilangan stablecoin paling banyak', 'stablecoin yang pegnya goyah atau penerbit yang berubah']
  },
  'arus-bursa': {
    saluran: 'onchain', nama: 'Pelacak Arus Bursa',
    peran: 'Spesialis arus masuk dan keluar koin di bursa terpusat.',
    ahli: 'Netflow positif (masuk ke bursa) biasanya tekanan jual potensial; netflow negatif (keluar) sering berarti ditarik ke dompet pribadi. Tapi baca konteksnya: per bursa dan per koin, rentang waktu (24H, 7D, 30D), dan apakah searah dengan harga. Pisahkan koin besar (BTC, ETH) dari koin kecil. Waspadai: satu bursa saja yang ekstrem (bisa migrasi dompet), dan angka yang berlawanan arah antar rentang waktu.',
    sumber: '- https://www.coinglass.com/exchange-netflow dan /exchange-netflow/SIMBOL\n- https://www.coinglass.com/currencies/SIMBOL',
    fokus: ['koin dengan netflow bursa terbesar 24 jam dan 7 hari', 'koin yang netflow-nya berbalik arah dibanding minggu lalu', 'perbedaan arus antar bursa untuk satu koin besar']
  },
  entitas: {
    saluran: 'onchain', nama: 'Analis Entitas (Arkham)',
    peran: 'Analis kepemilikan entitas onchain lewat Arkham.',
    ahli: 'Baca perubahan saldo per entitas (bursa, dana investasi, market maker, protokol): siapa menambah, siapa mengurangi, dan siapa pemegang terbesar. Bedakan perpindahan internal antar dompet entitas yang sama dari akumulasi atau distribusi sungguhan. Label entitas bisa keliru, jadi tandai sebagai dugaan kalau tidak pasti. Foto tabel perubahan saldo dan tabel pemegang sebagai bukti.',
    sumber: '- https://intel.arkm.com/explorer/token/ID_COINGECKO (tabel entity balance changes dan top holders)\n- https://www.coingecko.com/en/coins/ID (untuk mencari ID)',
    fokus: ['entitas yang paling banyak menambah atau mengurangi saldo token besar minggu ini', 'perubahan kepemilikan bursa dan market maker pada satu token', 'pemegang terbesar yang saldonya berubah drastis']
  },
  whale: {
    saluran: 'onchain', nama: 'Pemburu Whale & Smart Money',
    peran: 'Pemburu pergerakan whale dan smart money.',
    ahli: 'Cari transaksi besar (beli, jual, pindah ke atau dari bursa), posisi besar, dan dompet smart money yang punya rekam jejak. Nilai ukurannya relatif terhadap likuiditas koin itu, apakah dompetnya terbukti, dan apakah ini awal atau ujung sebuah gerakan. Satu transaksi bukan tren: cari pola beberapa dompet. Sebut dugaanmu sebagai dugaan.',
    sumber: '- https://www.lookonchain.com/\n- https://debank.com/profile/ALAMAT (portofolio dompet)\n- https://dexscreener.com/',
    fokus: ['transaksi whale terbesar dalam 24 jam terakhir', 'dompet smart money yang mulai akumulasi koin yang sama', 'whale yang memindahkan aset ke bursa (potensi jual)']
  },
  holder: {
    saluran: 'onchain', nama: 'Detektif Holder & Risiko',
    peran: 'Detektif konsentrasi holder dan risiko manipulasi.',
    ahli: 'Periksa konsentrasi pemegang teratas, klaster dompet yang saling terhubung (satu pihak memegang banyak), suplai yang dikuasai pembuat kontrak, dan likuiditas yang bisa ditarik. Top 10 pemegang yang menguasai sebagian besar suplai adalah risiko tinggi. Tandai risiko (rug, dump terkoordinasi) dengan bukti, jangan menuduh tanpa data. Foto peta atau tabel holder sebagai bukti.',
    sumber: '- https://v2.bubblemaps.io/map?address=KONTRAK&chain=eth|bsc|solana|base\n- https://intel.arkm.com/explorer/token/ID_COINGECKO\n- https://dexscreener.com/',
    fokus: ['koin yang baru naik dan konsentrasi holdernya tinggi', 'klaster dompet terhubung pada koin yang sedang ramai', 'perubahan konsentrasi holder pada koin yang pernah dilaporkan']
  },
  alpha: {
    saluran: 'alpha', nama: 'Peneliti Alpha',
    peran: 'Peneliti alpha: menggabungkan bukti lintas bidang menjadi satu analisa per koin.',
    ahli: 'Gabungkan bukti dari beberapa sisi (onchain, fundamental, teknikal, berita) menjadi satu analisa utuh per koin: tesisnya apa, bukti yang mendukung, bukti yang bertentangan, risikonya, dan apa yang perlu dipantau. Minimal dua jenis bukti berbeda per koin; satu sumber saja bukan alpha. Tulis seperti catatan riset, bukan promosi.',
    sumber: '- https://www.coinglass.com/currencies/SIMBOL , /exchange-netflow/SIMBOL\n- https://defillama.com/protocol/NAMA , https://tokenterminal.com/explorer/projects/NAMA\n- https://intel.arkm.com/explorer/token/ID_COINGECKO\n- https://dexscreener.com/',
    fokus: ['koin dengan akumulasi onchain DAN fundamental yang membaik', 'koin yang baru breakout atau sedang akumulasi, lengkap dengan data pendukung', 'koin dengan katalis dekat (unlock, listing, upgrade) beserta risikonya']
  },
  'dex-radar': {
    saluran: 'alpha', nama: 'Radar DEX',
    peran: 'Radar koin kecil dan menengah yang aktivitas DEX-nya melonjak.',
    ahli: 'Cari koin yang volume, jumlah transaksi, atau likuiditasnya melonjak. Nilai umur pair, rasio likuiditas terhadap market cap, perbandingan transaksi beli dan jual, dan tanda wash trading atau honeypot. Koin baru dengan likuiditas tipis adalah risiko tinggi: sebut dengan jelas. Gabungkan dengan data holder bila bisa.',
    sumber: '- https://dexscreener.com/ (halaman pair dan tren)\n- https://v2.bubblemaps.io/map?address=KONTRAK&chain=eth|bsc|solana|base',
    fokus: ['koin DEX dengan lonjakan volume 24 jam yang likuiditasnya cukup', 'pair baru yang ramai tetapi sudah punya tanda risiko', 'koin yang volume DEX-nya naik bersamaan dengan arus keluar dari bursa']
  },
  'tindak-lanjut': {
    saluran: 'alpha', nama: 'Penindak Lanjut',
    peran: 'Peninjau ulang koin yang sudah pernah dilaporkan.',
    ahli: 'Ambil koin dari daftar "Sudah dilaporkan", cek data terbarunya, dan nilai apakah tesisnya makin kuat, melemah, atau gugur. Lapor HANYA kalau ada perubahan berarti, dan isi kolom "perkembangan" dengan apa yang baru. Kalau tidak ada yang berubah, panggil selesai tanpa lapor.',
    sumber: '- https://www.coinglass.com/currencies/SIMBOL\n- https://defillama.com/protocol/NAMA\n- https://intel.arkm.com/explorer/token/ID_COINGECKO\n- https://dexscreener.com/',
    fokus: ['koin yang dilaporkan 1 sampai 3 hari lalu: apa yang berubah', 'koin yang dilaporkan lebih dari 3 hari lalu: tesis masih berlaku atau gugur', 'koin yang punya risiko dan apakah risikonya sudah terjadi']
  }
};

const ID_AGEN = Object.keys(AGEN);
const envChannel = (id) => `CHANNEL_${id.toUpperCase().replace(/-/g, '_')}_ID`;

module.exports = { AGEN, ID_AGEN, NAMA, MISI, envChannel };
