'use strict';
/*
 * Resep website untuk browser aplikasi. Semua JS di sini dijalankan DI DALAM halaman oleh WebBridge.java.
 * Mau tambah sumber data: tambah satu baris di SUMBER (alamat + judul kolom yang dicari).
 * Kalau sebuah situs ganti tampilan, yang perlu diubah cuma file ini.
 */
const J = (s) => JSON.stringify(s);

// Jumlah baris tabel yang difoto DAN dipakai di pesan (harus sama, supaya foto cocok dengan data).
const BARIS = 12;

/* butuh = potongan judul kolom yang wajib ada di tabel. login = perlu masuk dulu lewat tombol Buka Browser. */
const SUMBER = {
  netflow: { nama: 'CoinGlass Exchange Netflow', url: 'https://www.coinglass.com/exchange-netflow', butuh: ['Net Flow', 'Deposits', 'Withdrawals'] },
  fees: { nama: 'DefiLlama Fees', url: 'https://defillama.com/fees', butuh: ['Fees (7d)', 'Change (7d)'] },
  raises: { nama: 'DefiLlama Raises', url: 'https://defillama.com/raises', butuh: ['Date', 'Amount Raised', 'Round'] },
  stable: { nama: 'DefiLlama Stablecoins', url: 'https://defillama.com/stablecoins', butuh: ['Change (7d)', 'Market Cap'] },
  terminal: { nama: 'Token Terminal', url: 'https://tokenterminal.com/explorer/markets/blockchains', butuh: ['Revenue'], login: true },
  // Judul kolom / alamat di bawah ini belum diuji di situs asli. Alamat bisa diganti dari .env (URL_NANSEN=..., dst).
  nansen: { nama: 'Nansen', url: 'https://app.nansen.ai/token-screener', butuh: ['Token'], login: true },
  lookonchain: { nama: 'Lookonchain', url: 'https://www.lookonchain.com/', butuh: [], js: () => ambilDaftar(), gulir: '' },
  // Tiga baris di bawah: alamat contoh untuk /saluran cek; pesan otomatis memakai koin/dompet yang sedang dibahas
  bubblemaps: { nama: 'Bubblemaps', url: 'https://v2.bubblemaps.io/map?address=0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984&chain=eth', butuh: [], js: () => ambilKanvas(), gulir: '' },
  debank: { nama: 'DeBank', url: 'https://debank.com/profile/0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', butuh: ['Token', 'USD Value'] },
  arkham: { nama: 'Arkham', url: 'https://intel.arkm.com/explorer/token/uniswap', butuh: ['From', 'To', 'USD'], login: true }
};

// Cari tabel yang punya semua judul kolom. Dua cara: <table>/role=table, lalu "tabel dari kotak-kotak" (posisi di layar).
function ambilTabel(butuh, baris = BARIS) {
  return `(function(){
var need=${J(butuh.map((x) => x.toLowerCase()))},MAX=${Number(baris)};
function txt(e){return (e.innerText||'').replace(/\\s+/g,' ').trim();}
function punya(cells){return need.every(function(n){return cells.some(function(c){return c.toLowerCase().indexOf(n)>=0;});});}
function rect(x0,y0,x1,y1){var W=innerWidth,H=innerHeight,p=10;x0=Math.max(0,x0-p);y0=Math.max(0,y0-p);x1=Math.min(W,x1+p);y1=Math.min(H,y1+p);
 if(x1-x0<200||y1-y0<60)return null;return {fx:x0/W,fy:y0/H,fw:(x1-x0)/W,fh:(y1-y0)/H};}
function dompet(el){var h=(el&&el.href)||'',m=/address\\/(0x[0-9a-fA-F]{40})(?![0-9a-fA-F])/.exec(h);return m?m[1]:'';}
function out(header,rows,box,link){return JSON.stringify({header:header,rows:rows,link:link||[],rect:box,teks:(document.body.innerText||'').slice(0,4000)});}
function dariTabel(){
 var ts=[].slice.call(document.querySelectorAll('table,[role="table"],[role="grid"]'));
 for(var t=0;t<ts.length;t++){
  var trs=[].slice.call(ts[t].querySelectorAll('tr,[role="row"]'));
  for(var h=0;h<trs.length;h++){
   var sel='th,td,[role="columnheader"],[role="cell"],[role="gridcell"]';
   var head=[].slice.call(trs[h].querySelectorAll(sel)).map(txt);
   if(!punya(head))continue;
   trs[h].scrollIntoView({block:'start'});window.scrollBy(0,-90);
   var badan=trs.slice(h+1);
   if(!badan.length&&ts[t+1])badan=[].slice.call(ts[t+1].querySelectorAll('tr,[role="row"]'));
   var rows=[],els=[trs[h]],link=[];
   for(var i=0;i<badan.length&&rows.length<MAX;i++){
    var c=[].slice.call(badan[i].querySelectorAll(sel)).map(txt);
    if(c.length<2||!c.some(function(v){return v;})||badan[i].getBoundingClientRect().height<5)continue;
    rows.push(c);els.push(badan[i]);
    link.push([].map.call(badan[i].querySelectorAll('a[href]'),dompet).filter(Boolean));
   }
   if(!rows.length)continue;
   var a=ts[t].getBoundingClientRect(),y0=1e9,y1=0;
   els.forEach(function(e){var r=e.getBoundingClientRect();y0=Math.min(y0,r.top);y1=Math.max(y1,r.bottom);});
   return out(head,rows,rect(a.left,y0,a.right,y1),link);
  }
 }
 return null;
}
function dariKotak(sudah){
 var leaf=[];
 [].slice.call(document.body.querySelectorAll('*')).forEach(function(e){
  var own=[].some.call(e.childNodes,function(n){return n.nodeType===3&&n.textContent.trim();});
  if(!own)return;var r=e.getBoundingClientRect();if(r.width<2||r.height<2)return;
  var s=(e.textContent||'').replace(/\\s+/g,' ').trim();if(s&&s.length<80)leaf.push({el:e,s:s,x:(r.left+r.right)/2,y:(r.top+r.bottom)/2,l:r.left,r:r.right,t:r.top,b:r.bottom});
 });
 var first=leaf.filter(function(c){return c.s.toLowerCase().indexOf(need[0])>=0;});
 for(var k=0;k<first.length;k++){
  var y=first[k].y,head=leaf.filter(function(c){return Math.abs(c.y-y)<14;}).sort(function(a,b){return a.x-b.x;});
  if(!punya(head.map(function(c){return c.s;})))continue;
  if(!sudah&&head[0].t>200){head[0].el.scrollIntoView({block:'start'});window.scrollBy(0,-90);return dariKotak(true);}
  var key=head.indexOf(first[k]),hb=Math.max.apply(null,head.map(function(c){return c.b;}));
  var body=leaf.filter(function(c){return c.t>=hb-2&&c.x>=head[0].l-80&&c.x<=head[head.length-1].r+80;});
  function kolom(c){var best=0,d=1e9;head.forEach(function(h,i){var v=Math.min(Math.abs(h.x-c.x),Math.abs(h.l-c.l),Math.abs(h.r-c.r));if(v<d){d=v;best=i;}});return best;}
  var pusat=body.filter(function(c){return kolom(c)===key;}).map(function(c){return c.y;}).sort(function(a,b){return a-b;});
  pusat=pusat.filter(function(v,i){return !i||v-pusat[i-1]>18;});
  if(!pusat.length)continue;
  var gap=pusat.length>1?pusat[1]-pusat[0]:40;pusat=pusat.slice(0,MAX);
  var link=pusat.map(function(){return [];}),rows=pusat.map(function(){return head.map(function(){return [];});}),y1=hb,x0=head[0].l,x1=head[head.length-1].r;
  body.sort(function(a,b){return a.t-b.t||a.l-b.l;}).forEach(function(c){
   var bi=-1,d=gap/2+1;pusat.forEach(function(p,i){var v=Math.abs(p-c.y);if(v<d){d=v;bi=i;}});
   if(bi<0)return;rows[bi][kolom(c)].push(c.s);var w=dompet(c.el.closest('a[href]'));if(w)link[bi].push(w);y1=Math.max(y1,c.b);x0=Math.min(x0,c.l);x1=Math.max(x1,c.r);
  });
  return out(head.map(function(c){return c.s;}),rows.map(function(r){return r.map(function(v){return v.join(' ');});}),
   rect(x0,Math.min.apply(null,head.map(function(c){return c.t;})),x1,y1),link);
 }
 return null;
}
return dariTabel()||dariKotak()||JSON.stringify({header:null,rows:[],rect:null,teks:(document.body.innerText||'').slice(0,4000)});
})()`;
}

// Gulir sampai judul kolom pertama ada di dekat atas layar (supaya barisnya muat di foto).
function gulirKe(kata) {
  return `(function(){var k=${J(String(kata).toLowerCase())},a=[].slice.call(document.querySelectorAll('th,[role="columnheader"],div,span,h1,h2,h3'));` +
    `for(var i=0;i<a.length;i++){var e=a[i];if(e.childElementCount<=2){var t=(e.textContent||'').toLowerCase();if(t.length<60&&t.indexOf(k)>=0){e.scrollIntoView({block:'start'});window.scrollBy(0,-100);return;}}}})();`;
}

// Cari elemen kecil yang teksnya mengandung `anchor` (judul bagian halaman)
const FIND = (anchor) => `function F(){var a=${J(String(anchor))}.toLowerCase(),all=[].slice.call(document.querySelectorAll('h1,h2,h3,h4,div,span,p'));` +
  `for(var i=0;i<all.length;i++){var e=all[i];if(e.childElementCount<=2){var t=(e.innerText||'').toLowerCase();if(t.length<120&&t.indexOf(a)>=0)return e;}}return null;}`;

// Klik elemen kecil yang teksnya persis sama (mis. tombol "7D")
const CLICKS = (texts) => texts.map((t) => `(function(){var l=${J(String(t))},b=[].slice.call(document.querySelectorAll('button,a,div,span,li'));` +
  `for(var i=0;i<b.length;i++){if(b[i].childElementCount===0&&(b[i].innerText||'').trim()===l){b[i].click();return;}}})();`).join('');

// Langkah sebelum foto: gulir ke bagian `anchor`, lalu klik tombol-tombol
function pre({ anchor, clicks = [] }) {
  return `(function(){${anchor ? `${FIND(anchor)}var h=F();if(h)h.scrollIntoView({block:'start'});if(h)window.scrollBy(0,-80);` : ''}})();${CLICKS(clicks)}`;
}

// Bagian yang difoto: dari judul `anchor` sampai grafik pertama di bawahnya.
// Tanpa anchor (atau tidak ketemu): grafik/tabel terbesar yang terlihat. Hasil berupa pecahan layar.
function clip({ anchor } = {}) {
  return `(function(){var W=innerWidth,V=innerHeight,H=null;${anchor ? `${FIND(anchor)}H=F();` : ''}` +
    `var cs=[].slice.call(document.querySelectorAll('canvas,svg,iframe,table')),C=null,best=0;` +
    `for(var j=0;j<cs.length;j++){var r=cs[j].getBoundingClientRect();if(r.width<300||r.height<150||r.top>=V-100||r.bottom<=0)continue;` +
    `if(H){if(H.compareDocumentPosition(cs[j])&4){C=cs[j];break;}}else{var luas=r.width*Math.min(r.height,V);if(luas>best){best=luas;C=cs[j];}}}` +
    `if(!C&&!H)return null;var h=(H||C).getBoundingClientRect(),x0=h.left,y0=h.top,x1=h.right,y1=h.bottom;` +
    `if(C){var c=C.getBoundingClientRect();x0=Math.min(x0,c.left);x1=Math.max(x1,c.right);y1=Math.max(y1,c.bottom);y0=Math.min(y0,c.top);}` +
    `var p=10;x0=Math.max(0,x0-p);y0=Math.max(0,y0-p);x1=Math.min(W,x1+p);y1=Math.min(V,y1+p);` +
    `if(x1-x0<200||y1-y0<100)return null;return JSON.stringify({fx:x0/W,fy:y0/V,fw:(x1-x0)/W,fh:(y1-y0)/V});})()`;
}

// Resep: grafik harga CoinGlass per koin
function coinglassChart(base, { range = '7D', anchor = 'Price Chart' } = {}) {
  return { url: `https://www.coinglass.com/currencies/${base}`, pre: pre({ anchor, clicks: range ? [range] : [] }), clip: clip({ anchor }) };
}

// Resep: grafik setoran/penarikan exchange per koin
function coinglassNetflow(base) {
  const anchor = 'Deposits & Withdrawals vs Price';
  return { url: `https://www.coinglass.com/exchange-netflow/${base}`, pre: pre({ anchor }), clip: clip({ anchor }) };
}

// Daftar berita/kartu (bukan tabel): ambil beberapa teks pertama yang berisi aktivitas whale, potong di situ.
function ambilDaftar(maks = 5) {
  return `(function(){
var re=/(whale|wallet|deposit|withdr|bought|sold|transfer|unstake|accumulat)/i;
function txt(e){return (e.innerText||'').replace(/\\s+/g,' ').trim();}
function cocok(e){var t=txt(e);return t.length>=50&&t.length<=600&&re.test(t)&&/\\d/.test(t);}
var all=[].slice.call(document.querySelectorAll('li,article,p,a,div,h2,h3')).filter(cocok);
var dalam=all.filter(function(e){return !all.some(function(o){return o!==e&&e.contains(o);});});
var seen={},pilih=[];
dalam.forEach(function(e){var t=txt(e);if(pilih.length<${Number(maks)}&&!seen[t]&&e.getBoundingClientRect().height>5){seen[t]=1;pilih.push(e);}});
var teks=(document.body.innerText||'').slice(0,4000);
if(!pilih.length)return JSON.stringify({header:null,rows:[],rect:null,teks:teks});
pilih[0].scrollIntoView({block:'start'});window.scrollBy(0,-90);
var W=innerWidth,H=innerHeight,x0=1e9,y0=1e9,x1=0,y1=0,rows=[];
for(var i=0;i<pilih.length;i++){var r=pilih[i].getBoundingClientRect();if(r.bottom>H&&rows.length)break;
 rows.push([txt(pilih[i])]);x0=Math.min(x0,r.left);y0=Math.min(y0,r.top);x1=Math.max(x1,r.right);y1=Math.max(y1,r.bottom);}
x0=Math.max(0,x0-10);y0=Math.max(0,y0-10);x1=Math.min(W,x1+10);y1=Math.min(H,y1+10);
return JSON.stringify({header:['Berita'],rows:rows,rect:{fx:x0/W,fy:y0/H,fw:(x1-x0)/W,fh:(y1-y0)/H},teks:teks});
})()`;
}

// Peta gelembung = kanvas/svg besar. Tanpa itu jangan memotret apa pun (supaya tidak mengirim halaman kosong).
function ambilKanvas() {
  return `(function(){var W=innerWidth,H=innerHeight,C=null,best=0;
[].slice.call(document.querySelectorAll('canvas,svg')).forEach(function(e){var r=e.getBoundingClientRect();
 if(r.width>=400&&r.height>=300&&r.top<H&&r.width*r.height>best){best=r.width*r.height;C=r;}});
var teks=(document.body.innerText||'').slice(0,4000);
if(!C)return JSON.stringify({header:null,rows:[],rect:null,teks:teks});
var x0=Math.max(0,C.left),y0=Math.max(0,C.top),x1=Math.min(W,C.right),y1=Math.min(H,C.bottom);
return JSON.stringify({header:['Peta'],rows:[['ada']],rect:{fx:x0/W,fy:y0/H,fw:(x1-x0)/W,fh:(y1-y0)/H},teks:teks});
})()`;
}

// Halaman token Arkham (pakai ID CoinGecko). Harus sudah login lewat tombol Buka Browser.
const arkham = (id) => ({ nama: 'Arkham', url: `https://intel.arkm.com/explorer/token/${encodeURIComponent(id)}`, butuh: ['From', 'To', 'USD'], login: true });

const RANTAI = { ethereum: 'eth', 'binance-smart-chain': 'bsc', solana: 'solana', base: 'base', 'arbitrum-one': 'arbitrum', 'polygon-pos': 'polygon', avalanche: 'avalanche' };
const bubblemaps = (chain, address, pola) => ({ ...SUMBER.bubblemaps, url: (pola || 'https://v2.bubblemaps.io/map?address={address}&chain={chain}')
  .replace('{address}', encodeURIComponent(address)).replace('{chain}', chain) });
const debank = (alamat) => ({ ...SUMBER.debank, url: `https://debank.com/profile/${alamat}` });

// Resep bebas lewat /web foto. Tanpa anchor → pilih grafik/tabel terbesar otomatis.
function custom(url, { anchor, clicks = [] } = {}) {
  return { url, pre: pre({ anchor, clicks }), clip: clip({ anchor }) };
}

module.exports = { SUMBER, BARIS, ambilTabel, gulirKe, coinglassChart, coinglassNetflow, arkham, bubblemaps, debank, RANTAI, ambilDaftar, ambilKanvas, custom };
