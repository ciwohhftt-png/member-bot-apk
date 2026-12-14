'use strict';
/*
 * Resep website untuk browser aplikasi. Tiap resep = alamat + langkah klik + bagian halaman yang difoto.
 * Mau tambah website baru (alpha hunting): cukup tambah fungsi resep di sini.
 * Semua JS di bawah dijalankan di dalam halaman oleh WebBridge.java.
 */
const J = (s) => JSON.stringify(String(s));

// Cari elemen kecil yang teksnya mengandung `anchor` (judul bagian halaman)
const FIND = (anchor) => `function F(){var a=${J(anchor)}.toLowerCase(),all=[].slice.call(document.querySelectorAll('h1,h2,h3,h4,div,span,p'));` +
  `for(var i=0;i<all.length;i++){var e=all[i];if(e.childElementCount<=2){var t=(e.innerText||'').toLowerCase();if(t.length<120&&t.indexOf(a)>=0)return e;}}return null;}`;

// Klik elemen kecil yang teksnya persis sama (mis. tombol "7D")
const CLICKS = (texts) => texts.map((t) => `(function(){var l=${J(t)},b=[].slice.call(document.querySelectorAll('button,a,div,span,li'));` +
  `for(var i=0;i<b.length;i++){if(b[i].childElementCount===0&&(b[i].innerText||'').trim()===l){b[i].click();return;}}})();`).join('');

// Langkah sebelum foto: gulir ke bagian `anchor`, lalu klik tombol-tombol
function pre({ anchor, clicks = [] }) {
  return `(function(){${anchor ? `${FIND(anchor)}var h=F();if(h)h.scrollIntoView({block:'start'});if(h)window.scrollBy(0,-120);` : ''}})();${CLICKS(clicks)}`;
}

// Bagian yang difoto: dari judul `anchor` sampai grafik (canvas/svg) pertama di bawahnya.
// Hasil berupa pecahan layar supaya tidak tergantung skala WebView.
function clip({ anchor }) {
  return `(function(){${FIND(anchor)}var H=F();if(!H)return null;var cs=[].slice.call(document.querySelectorAll('canvas,svg')),C=null;` +
    `for(var j=0;j<cs.length;j++){var r=cs[j].getBoundingClientRect();if(r.width>=300&&r.height>=120&&(H.compareDocumentPosition(cs[j])&4)){C=cs[j];break;}}` +
    `var h=H.getBoundingClientRect(),x0=h.left,y0=h.top,x1=h.right,y1=h.bottom;` +
    `if(C){var c=C.getBoundingClientRect();x0=Math.min(x0,c.left);x1=Math.max(x1,c.right);y1=Math.max(y1,c.bottom);}` +
    `var W=innerWidth,V=innerHeight,p=8;x0=Math.max(0,x0-p);y0=Math.max(0,y0-p);x1=Math.min(W,x1+p);y1=Math.min(V,y1+p);` +
    `if(x1-x0<100||y1-y0<80)return null;return JSON.stringify({fx:x0/W,fy:y0/V,fw:(x1-x0)/W,fh:(y1-y0)/V});})()`;
}

// Resep: grafik harga CoinGlass per koin
function coinglassChart(base, { range = '7D', anchor = 'Price Chart' } = {}) {
  return {
    url: `https://www.coinglass.com/currencies/${base}`,
    pre: pre({ anchor, clicks: range ? [range] : [] }),
    clip: clip({ anchor })
  };
}

// Resep bebas untuk eksperimen lewat /web foto
function custom(url, { anchor, clicks = [] } = {}) {
  return { url, pre: pre({ anchor, clicks }), clip: anchor ? clip({ anchor }) : '' };
}

module.exports = { coinglassChart, custom };
