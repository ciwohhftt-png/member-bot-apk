package id.bot.member;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import org.json.JSONTokener;

// Browser tanpa tampilan (WebView) untuk bot. Node memanggilnya lewat HTTP lokal 127.0.0.1.
// Port + kunci rahasia ditulis ke files/web.json (hanya bisa dibaca aplikasi ini).
class WebBridge {
  private static final String JS =
      "(function(){var b=document.body;return JSON.stringify({t:document.title,u:location.href,"
      + "x:(b?b.innerText:'').slice(0,60000),"
      + "l:Array.prototype.slice.call(document.querySelectorAll('a[href]'),0,80).map(function(a){"
      + "return [(a.innerText||'').trim().slice(0,120),a.href];})});})()";

  private final Context ctx;
  private final File info;
  private final String key;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final Semaphore one = new Semaphore(1);
  private WebView web;

  WebBridge(Context c, File filesDir) {
    ctx = c.getApplicationContext();
    info = new File(filesDir, "web.json");
    byte[] k = new byte[24];
    new SecureRandom().nextBytes(k);
    StringBuilder sb = new StringBuilder();
    for (byte x : k) sb.append(String.format("%02x", x));
    key = sb.toString();
  }

  void start() throws Exception {
    final ServerSocket server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
    JSONObject o = new JSONObject();
    o.put("port", server.getLocalPort());
    o.put("key", key);
    try (Writer w = new OutputStreamWriter(new FileOutputStream(info), StandardCharsets.UTF_8)) { w.write(o.toString()); }
    info.setReadable(false, false);
    info.setReadable(true, true);
    Thread t = new Thread(() -> {
      while (true) {
        try {
          final Socket s = server.accept();
          new Thread(() -> handle(s), "web-req").start();
        } catch (IOException e) { return; }
      }
    }, "web-bridge");
    t.setDaemon(true);
    t.start();
  }

  private void handle(Socket s) {
    try (Socket sock = s) {
      sock.setSoTimeout(10000);
      BufferedReader in = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8));
      String line = in.readLine();
      String hdrKey = "";
      for (String h; (h = in.readLine()) != null && !h.isEmpty(); )
        if (h.toLowerCase().startsWith("x-key:")) hdrKey = h.substring(6).trim();
      JSONObject out;
      if (line == null || !MessageDigest.isEqual(hdrKey.getBytes(), key.getBytes())) {
        out = err("Kunci salah");
      } else {
        out = route(line);
      }
      byte[] body = out.toString().getBytes(StandardCharsets.UTF_8);
      OutputStream os = sock.getOutputStream();
      os.write(("HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: " + body.length
          + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.UTF_8));
      os.write(body);
      os.flush();
    } catch (Throwable ignored) {}
  }

  private JSONObject route(String requestLine) {
    try {
      String[] p = requestLine.split(" ");
      URI u = new URI("http://x" + p[1]);
      boolean shot = "/shot".equals(u.getPath());
      if (!shot && !"/open".equals(u.getPath())) return err("Tidak dikenal");
      String url = null;
      long wait = 2000;
      int cropY = 0, cropH = 1080;
      String pre = "", clipJs = "", dataJs = "";
      for (String kv : u.getRawQuery().split("&")) {
        int i = kv.indexOf('=');
        if (i < 0) continue;
        String k = kv.substring(0, i), v = URLDecoder.decode(kv.substring(i + 1), "UTF-8");
        if (k.equals("url")) url = v;
        if (k.equals("wait")) wait = Math.max(0, Math.min(10000, Long.parseLong(v)));
        if (k.equals("pre")) pre = v;
        if (k.equals("clip")) clipJs = v;
        if (k.equals("js")) dataJs = v;
        if (k.equals("y")) cropY = Math.max(0, Math.min(2000, Integer.parseInt(v)));
        if (k.equals("h")) cropH = Math.max(200, Math.min(2400, Integer.parseInt(v)));
      }
      String bad = checkUrl(url);
      if (bad != null) return err(bad);
      return shot ? shotPage(url, wait, cropY, cropH, pre, clipJs, dataJs) : openPage(url, wait);
    } catch (Throwable e) {
      return err("Permintaan rusak: " + e.getMessage());
    }
  }

  // Hanya http/https ke alamat publik (blok localhost & jaringan lokal)
  private static String checkUrl(String url) {
    try {
      URI u = new URI(url);
      String sc = u.getScheme();
      if (sc == null || !(sc.equals("http") || sc.equals("https")) || u.getHost() == null) return "Alamat harus http:// atau https://";
      InetAddress a = InetAddress.getByName(u.getHost());
      if (a.isLoopbackAddress() || a.isSiteLocalAddress() || a.isLinkLocalAddress() || a.isAnyLocalAddress())
        return "Alamat lokal diblokir";
      return null;
    } catch (Throwable e) {
      return "Alamat tidak valid";
    }
  }

  private JSONObject openPage(final String url, final long waitMs) throws Exception {
    if (!one.tryAcquire(40, TimeUnit.SECONDS)) return err("Browser sedang sibuk, coba lagi");
    try {
      final String[] res = new String[1];
      final String[] fail = new String[1];
      final CountDownLatch done = new CountDownLatch(1);
      ui.post(() -> {
        try {
          ensureWeb();
          web.setWebViewClient(new WebViewClient() {
            boolean fired;
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
              String sc = r.getUrl().getScheme();
              return !("http".equals(sc) || "https".equals(sc));
            }
            @Override public void onPageFinished(WebView v, String u) {
              if (fired || "about:blank".equals(u)) return;
              fired = true;
              ui.postDelayed(() -> v.evaluateJavascript(JS, val -> { res[0] = val; done.countDown(); }), waitMs);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
              if (r.isForMainFrame() && !fired) { fired = true; fail[0] = "Gagal memuat: " + e.getDescription(); done.countDown(); }
            }
          });
          web.loadUrl(url);
        } catch (Throwable e) {
          fail[0] = "WebView error: " + e;
          done.countDown();
        }
      });
      boolean ok = done.await(35, TimeUnit.SECONDS);
      ui.post(() -> { if (web != null) { web.stopLoading(); web.loadUrl("about:blank"); } });
      if (!ok) return err("Timeout, halaman terlalu lama dimuat");
      if (fail[0] != null) return err(fail[0]);
      if (res[0] == null || res[0].equals("null")) return err("Halaman kosong");
      JSONObject d = new JSONObject((String) new JSONTokener(res[0]).nextValue());
      JSONObject out = new JSONObject();
      out.put("ok", true);
      out.put("title", d.optString("t"));
      out.put("url", d.optString("u"));
      out.put("text", d.optString("x"));
      out.put("links", d.optJSONArray("l"));
      return out;
    } finally {
      one.release();
    }
  }

  // Screenshot halaman → files/shots/shot-xxx.png, plus data dari tampilan yang SAMA.
  // pre  = JS dijalankan dulu (gulir/klik tombol); clip = JS yang mengembalikan {fx,fy,fw,fh} (pecahan layar) bagian yang difoto;
  // js   = JS pengambil data (mengembalikan string JSON; kalau berisi "rect", bagian itu yang difoto).
  private static final int LEBAR = 1920, TINGGI = 2160; // ukuran gambar (piksel)
  private static final int LEBAR_HALAMAN = 1280;        // lebar halaman yang dilihat situs: tampilan laptop

  private static final class Hasil {
    volatile String data = "", title = "", url = "";
  }

  private JSONObject shotPage(final String url, final long waitMs, final int cropY, final int cropH,
                              final String pre, final String clipJs, final String dataJs) throws Exception {
    if (!one.tryAcquire(70, TimeUnit.SECONDS)) return err("Browser sedang sibuk, coba lagi");
    try {
      final String[] fail = new String[1];
      final Hasil hasil = new Hasil();
      final File dir = new File(info.getParentFile(), "shots");
      dir.mkdirs();
      final File png = new File(dir, "shot-" + System.nanoTime() + ".png"); // nama unik supaya tidak saling timpa
      final CountDownLatch done = new CountDownLatch(1);
      final boolean[] batal = new boolean[1];
      ui.post(() -> {
        try {
          ensureWeb();
          web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
          web.measure(View.MeasureSpec.makeMeasureSpec(LEBAR, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(TINGGI, View.MeasureSpec.EXACTLY));
          web.layout(0, 0, LEBAR, TINGGI);
          web.setWebViewClient(new WebViewClient() {
            boolean fired;
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
              String sc = r.getUrl().getScheme();
              return !("http".equals(sc) || "https".equals(sc));
            }
            @Override public void onPageFinished(WebView v, String u) {
              if (fired || "about:blank".equals(u)) return;
              fired = true;
              // Paksa lebar halaman ala laptop (tanpa ini layar HP membuat situs pakai tampilan sempit)
              float skala = LEBAR / ctx.getResources().getDisplayMetrics().density / LEBAR_HALAMAN;
              String isi = "width=" + LEBAR_HALAMAN + ",initial-scale=" + skala + ",minimum-scale=" + skala + ",maximum-scale=" + skala;
              v.evaluateJavascript("(function(){var m=document.querySelector('meta[name=viewport]');"
                  + "if(!m){m=document.createElement('meta');m.name='viewport';document.head.appendChild(m);}"
                  + "m.setAttribute('content','" + isi + "');window.dispatchEvent(new Event('resize'));})()", null);
              // Tutup banner cookie (tombol "Accept") sebelum difoto
              v.evaluateJavascript("(function(){var b=[].slice.call(document.querySelectorAll('button,a'));"
                  + "for(var i=0;i<b.length;i++){if(/^(accept|accept all|allow all|agree|got it|i agree)$/i.test((b[i].innerText||'').trim())){b[i].click();break;}}})()", null);
              ui.postDelayed(() -> tunggu(v, "", 0, () -> {
                if (batal[0]) return;
                if (!pre.isEmpty()) v.evaluateJavascript(pre, null);
                ui.postDelayed(() -> {
                  if (batal[0]) return;
                  hasil.title = v.getTitle() == null ? "" : v.getTitle();
                  hasil.url = v.getUrl() == null ? "" : v.getUrl();
                  String skrip = dataJs.isEmpty() ? clipJs : dataJs;
                  if (skrip.isEmpty()) { grab(v, 0, cropY, LEBAR, cropH, LEBAR, TINGGI, png, fail, done); return; }
                  v.evaluateJavascript(skrip, val -> {
                    if (batal[0]) return;
                    int x = 0, y = cropY, cw = LEBAR, chh = cropH;
                    try {
                      if (val != null && !val.equals("null")) {
                        Object o = new JSONTokener(val).nextValue();
                        if (o instanceof String) { if (!dataJs.isEmpty()) hasil.data = (String) o; o = new JSONTokener((String) o).nextValue(); }
                        JSONObject r = (JSONObject) o;
                        if (!dataJs.isEmpty()) r = r.getJSONObject("rect");
                        x = (int) (r.getDouble("fx") * LEBAR);
                        y = (int) (r.getDouble("fy") * TINGGI);
                        cw = (int) (r.getDouble("fw") * LEBAR);
                        chh = (int) (r.getDouble("fh") * TINGGI);
                      }
                    } catch (Throwable ignored) {} // tidak ketemu → pakai potongan manual y/h
                    grab(v, x, y, cw, chh, LEBAR, TINGGI, png, fail, done);
                  });
                }, 2000);
              }), Math.max(waitMs, 3000));
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
              if (r.isForMainFrame() && !fired) { fired = true; fail[0] = "Gagal memuat: " + e.getDescription(); done.countDown(); }
            }
          });
          web.loadUrl(url);
        } catch (Throwable e) {
          fail[0] = "WebView error: " + e;
          done.countDown();
        }
      });
      boolean ok = done.await(75, TimeUnit.SECONDS);
      // hentikan langkah yang masih antre supaya tidak mengenai halaman permintaan berikutnya
      ui.post(() -> { batal[0] = true; if (web != null) { web.stopLoading(); web.loadUrl("about:blank"); } });
      if (!ok) return err("Timeout, halaman terlalu lama dimuat");
      boolean adaFoto = png.exists() && png.length() > 0;
      if (fail[0] != null && hasil.data.isEmpty()) return err(fail[0]);
      JSONObject out = new JSONObject();
      out.put("ok", true);
      if (adaFoto) out.put("file", png.getAbsolutePath());
      else out.put("fotoError", fail[0] == null ? "foto tidak tersimpan" : fail[0]);
      out.put("data", hasil.data);
      out.put("title", hasil.title);
      out.put("url", hasil.url);
      return out;
    } finally {
      one.release();
    }
  }

  // Tunggu isi halaman selesai dimuat: panjang teks sama dua kali berturut-turut (maksimal ~10 detik).
  private void tunggu(final WebView v, final String lama, final int kali, final Runnable lanjut) {
    v.evaluateJavascript("String(document.body?document.body.innerText.length:0)", val -> {
      if (kali >= 8 || (val != null && val.equals(lama) && !val.equals("\"0\""))) lanjut.run();
      else ui.postDelayed(() -> tunggu(v, val == null ? "" : val, kali + 1, lanjut), 1200);
    });
  }

  // Ambil gambar WebView, potong, simpan PNG. Dipanggil di thread utama.
  private void grab(WebView v, int x, int y, int cw, int ch, int w, int vh, File png, String[] fail, CountDownLatch done) {
    try {
      x = Math.max(0, Math.min(x, w - 50));
      y = Math.max(0, Math.min(y, vh - 50));
      cw = Math.min(cw, w - x);
      ch = Math.min(ch, vh - y);
      Bitmap full = Bitmap.createBitmap(w, vh, Bitmap.Config.ARGB_8888);
      Canvas cv = new Canvas(full);
      cv.translate(-v.getScrollX(), -v.getScrollY()); // ambil bagian yang sedang tampil, bukan dari atas halaman
      v.draw(cv);
      Bitmap bmp = Bitmap.createBitmap(full, x, y, cw, ch);
      full.recycle();
      java.util.HashSet<Integer> colors = new java.util.HashSet<>();
      for (int yy = 0; yy < ch; yy += 20) for (int xx = 0; xx < cw; xx += 20) colors.add(bmp.getPixel(xx, yy));
      if (colors.size() < 6) fail[0] = "Hasil screenshot kosong (halaman belum tampil atau diblok)";
      else try (OutputStream o = new FileOutputStream(png)) { bmp.compress(Bitmap.CompressFormat.PNG, 100, o); }
      bmp.recycle();
    } catch (Throwable e) { fail[0] = "Screenshot gagal: " + e; }
    done.countDown();
  }

  // Wajib dipanggil di thread utama
  private void ensureWeb() {
    if (web != null) return;
    web = new WebView(ctx);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setUserAgentString(s.getUserAgentString().replace("; wv", "").replace(" Mobile", "")); // minta tampilan desktop
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(true);
    web.setInitialScale(0); // biar skala dari meta viewport dipakai
    web.layout(0, 0, 1080, 1920);
  }

  private static JSONObject err(String m) {
    JSONObject o = new JSONObject();
    try { o.put("ok", false); o.put("error", m); } catch (Exception ignored) {}
    return o;
  }
}
