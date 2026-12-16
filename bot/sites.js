'use strict';
/*
 * JavaScript yang dijalankan DI DALAM halaman oleh WebBridge.java (baca halaman, gulir, potong foto).
 */
const J = (s) => JSON.stringify(s);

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

/* ───────── Dipakai agen riset: baca halaman per "bagian" lalu foto bagian yang dipilih ───────── */

// Daftar bagian halaman yang bisa difoto (tabel, grafik, kartu). Dipakai saat membaca DAN memotret.
const BLOK = `function __blok(){
 function txt(e){return (e.innerText||'').replace(/[ \\t]+/g,' ').replace(/\\n\\s*\\n+/g,'\\n').trim();}
 var cand=[];
 [].slice.call(document.body.querySelectorAll('table,[role="table"],[role="grid"],article,section,div,ul,ol,canvas')).forEach(function(e){
  var r=e.getBoundingClientRect(); if(r.width<320||r.height<110||r.height>2500)return;
  var st=getComputedStyle(e); if(st.visibility==='hidden'||st.display==='none')return;
  var tabel=e.matches('table,[role="table"],[role="grid"]'), kanvas=e.tagName==='CANVAS';
  var kartu=e.matches('article,section,ul,ol')||(parseFloat(st.borderTopLeftRadius)>0&&(st.backgroundColor!=='rgba(0, 0, 0, 0)'||parseFloat(st.borderTopWidth)>0||st.boxShadow!=='none'))
    ||parseFloat(st.borderTopWidth)>0||!!e.querySelector(':scope > h1,:scope > h2,:scope > h3,:scope > h4');
  if(!tabel&&!kanvas&&!kartu)return;
  var t=txt(e); if(!kanvas&&t.length<25)return; if(!tabel&&t.length>5000)return;
  var grafik=kanvas||[].some.call(e.querySelectorAll('canvas,svg'),function(c){var b=c.getBoundingClientRect();return b.width>=200&&b.height>=120;});
  cand.push({e:e,t:t,h:r.height,jenis:tabel?'tabel':grafik?'grafik':'kartu'});
 });
 var keep=[];
 cand.forEach(function(c){
  if(keep.some(function(k){return k.e.contains(c.e);}))return;
  if(c.h>900&&c.jenis!=='tabel'&&cand.some(function(o){return o!==c&&c.e.contains(o.e)&&o.h>=110;}))return;
  keep.push(c);
 });
 var heads=[].slice.call(document.querySelectorAll('h1,h2,h3,h4'));
 return keep.slice(0,16).map(function(c,i){
  var h=c.e.querySelector('h1,h2,h3,h4,caption'),luar=null;
  if(!h){heads.forEach(function(x){if(c.e.compareDocumentPosition(x)&2)luar=x;});}
  var judul=((h&&txt(h))||(c.jenis!=='grafik'&&luar&&txt(luar))||c.t.split('\\n')[0]||(luar&&txt(luar))||c.jenis).slice(0,80);
  return {no:i+1,el:c.e,luar:luar,judul:judul,jenis:c.jenis,teks:c.t};
 });
}`;

// Baca halaman: teks, daftar bagian, dan tautan untuk diselidiki lebih lanjut
function baca() {
  return `(function(){${BLOK}
var seen={},tautan=[];
[].slice.call(document.querySelectorAll('a[href]')).forEach(function(a){var t=(a.innerText||'').replace(/\\s+/g,' ').trim();
 if(tautan.length<20&&t.length>1&&t.length<90&&/^https?:/.test(a.href)&&!seen[a.href]){seen[a.href]=1;tautan.push([t,a.href]);}});
return JSON.stringify({teks:(document.body.innerText||'').slice(0,5000),tautan:tautan,
 blok:__blok().map(function(b){return {no:b.no,judul:b.judul,jenis:b.jenis,cuplikan:b.teks.slice(0,450)};})});})()`;
}

const PILIH = (b) => `var L=__blok(),J=${J(String(b.judul))},N=${Number(b.no)},K=${J(String(b.jenis))};
var B=L.filter(function(x){return x.no===N&&x.judul===J;})[0]||L.filter(function(x){return x.judul===J&&x.jenis===K;})[0]||L.filter(function(x){return x.judul===J;})[0];`;

// Gulir ke bagian itu (dijalankan sebelum foto, supaya grafik sempat tampil).
// Kalau halaman memakai kotak gulir di dalam (bukan jendela utama), kotak itu yang digulir.
// Juga menaruh kotak penanda 8x8 magenta di margin kiri-atas bagian itu: dari bentuknya di foto, png.js tahu apakah gambar tertarik.
const gulirBlok = (b) => `(function(){${BLOK}${PILIH(b)}if(B){var p=document.createElement('div');p.style.cssText='height:1600px;width:1px';document.body.appendChild(p);B.el.scrollIntoView({block:'start'});window.scrollBy(0,-60);
var t=B.el.getBoundingClientRect().top;if(t<10||t>200){var a=B.el.parentElement;while(a&&a!==document.body){var cs=getComputedStyle(a);if(/(auto|scroll)/.test(cs.overflowY)&&a.scrollHeight>a.clientHeight+20){a.scrollTop+=B.el.getBoundingClientRect().top-60;break;}a=a.parentElement;}}
var q=B.el.getBoundingClientRect(),L=q.left-9,T=q.top-9,o=document.getElementById('__penanda');if(o)o.remove();
if(L>=1&&T>=1){var d=document.createElement('div');d.id='__penanda';d.style.cssText='position:fixed;left:'+L+'px;top:'+T+'px;width:8px;height:8px;background:#ff00ff;margin:0;padding:0;border:0;z-index:2147483647;pointer-events:none';document.body.appendChild(d);}}})();`;

// Kotak potong bagian itu + teks yang BENAR-BENAR ada di dalam foto.
// Bagian bawah yang kosong dibuang; atas/bawah: true kalau bagian itu terpotong oleh tepi layar.
function potretBlok(b) {
  return `(function(){${BLOK}${PILIH(b)}
if(!B)return JSON.stringify({rect:null,teks:''});
var W=innerWidth,H=innerHeight,r=B.el.getBoundingClientRect(),x0=r.left,y0=r.top,x1=r.right,y1=r.bottom,judulLuar=null;
if(B.luar){var q=B.luar.getBoundingClientRect();if(q.bottom<=r.top+5&&r.top-q.bottom<90&&q.top>=0){judulLuar=B.luar;y0=q.top;x0=Math.min(x0,q.left);}}
var atas=y0<-2,bawah=r.bottom>H+2;
var isi=-1,wk=document.createTreeWalker(B.el,NodeFilter.SHOW_TEXT),nn;
while((nn=wk.nextNode())){if(!nn.textContent.trim())continue;var rg=document.createRange();rg.selectNodeContents(nn);var cc=rg.getBoundingClientRect();if(cc.width&&cc.height&&cc.top<H&&cc.bottom>isi)isi=cc.bottom;}
[].slice.call(B.el.querySelectorAll('canvas,svg,img')).forEach(function(c){var u=c.getBoundingClientRect();if(u.width>=40&&u.height>=40&&u.top<H&&u.bottom>isi)isi=u.bottom;});
if(isi>0&&isi+14<y1)y1=isi+14;
x0=Math.max(0,x0-10);y0=Math.max(0,y0-10);x1=Math.min(W,x1+10);y1=Math.min(H,y1+10,y0+1300);
if(x1-x0<280||y1-y0<110)return JSON.stringify({rect:null,teks:''});
var out='',pos=null;
[judulLuar,B.el].forEach(function(root){if(!root)return;var w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),n;
 while((n=w.nextNode())){var s=n.textContent.replace(/\\s+/g,' ').trim();if(!s)continue;var g=document.createRange();g.selectNodeContents(n);var c=g.getBoundingClientRect();
  if(!c.width||c.left+c.width/2<x0||c.left+c.width/2>x1||c.top+c.height/2<y0||c.top+c.height/2>y1)continue;
  out+=(pos===null?'':Math.abs(c.top-pos)<6?' ':'\\n')+s;pos=c.top;}});
return JSON.stringify({rect:{fx:x0/W,fy:y0/H,fw:(x1-x0)/W,fh:(y1-y0)/H},teks:out.slice(0,3500),atas:atas,bawah:bawah});})()`;
}

// Klik pilihan rentang waktu (hanya tombol seperti 24H / 7D / 30D)
const klikRentang = (t) => CLICKS([t]);

// Resep bebas lewat /web foto. Tanpa anchor → pilih grafik/tabel terbesar otomatis.
function custom(url, { anchor, clicks = [] } = {}) {
  return { url, pre: pre({ anchor, clicks }), clip: clip({ anchor }) };
}

module.exports = { coinglassChart, custom, baca, gulirBlok, potretBlok, klikRentang };
