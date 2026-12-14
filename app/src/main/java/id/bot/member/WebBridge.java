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
      String pre = "", clipJs = "";
      for (String kv : u.getRawQuery().split("&")) {
        int i = kv.indexOf('=');
        if (i < 0) continue;
        String k = kv.substring(0, i), v = URLDecoder.decode(kv.substring(i + 1), "UTF-8");
        if (k.equals("url")) url = v;
        if (k.equals("wait")) wait = Math.max(0, Math.min(10000, Long.parseLong(v)));
        if (k.equals("pre")) pre = v;
        if (k.equals("clip")) clipJs = v;
        if (k.equals("y")) cropY = Math.max(0, Math.min(2000, Integer.parseInt(v)));
        if (k.equals("h")) cropH = Math.max(200, Math.min(2400, Integer.parseInt(v)));
      }
      String bad = checkUrl(url);
      if (bad != null) return err(bad);
      return shot ? shotPage(url, wait, cropY, cropH, pre, clipJs) : openPage(url, wait);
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

  // Screenshot halaman → files/shots/shot.png.
  // pre  = JS dijalankan dulu (gulir/klik tombol); clip = JS yang mengembalikan {fx,fy,fw,fh} (pecahan layar) bagian yang difoto.
  private JSONObject shotPage(final String url, final long waitMs, final int cropY, final int cropH,
                              final String pre, final String clipJs) throws Exception {
    if (!one.tryAcquire(80, TimeUnit.SECONDS)) return err("Browser sedang sibuk, coba lagi");
    try {
      final int w = 1920, vh = 2160; // layar virtual ukuran laptop (Full HD lebar), tinggi supaya chart ikut termuat
      final String[] fail = new String[1];
      final File dir = new File(info.getParentFile(), "shots");
      dir.mkdirs();
      final File png = new File(dir, "shot-" + System.nanoTime() + ".png"); // nama unik supaya tidak saling timpa
      final CountDownLatch done = new CountDownLatch(1);
      ui.post(() -> {
        try {
          ensureWeb();
          web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
          web.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(vh, View.MeasureSpec.EXACTLY));
          web.layout(0, 0, w, vh);
          web.setWebViewClient(new WebViewClient() {
            boolean fired;
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
              String sc = r.getUrl().getScheme();
              return !("http".equals(sc) || "https".equals(sc));
            }
            @Override public void onPageFinished(WebView v, String u) {
              if (fired || "about:blank".equals(u)) return;
              fired = true;
              // Tutup banner cookie (tombol "Accept") sebelum difoto
              v.evaluateJavascript("(function(){var b=[].slice.call(document.querySelectorAll('button,a'));"
                  + "for(var i=0;i<b.length;i++){if(/^(accept|accept all|allow all|agree|got it|i agree)$/i.test((b[i].innerText||'').trim())){b[i].click();break;}}})()", null);
              ui.postDelayed(() -> {
                if (!pre.isEmpty()) v.evaluateJavascript(pre, null);
                ui.postDelayed(() -> {
                  if (clipJs.isEmpty()) { grab(v, 0, cropY, w, cropH, w, vh, png, fail, done); return; }
                  v.evaluateJavascript(clipJs, val -> {
                    int x = 0, y = cropY, cw = w, chh = cropH;
                    try {
                      if (val != null && !val.equals("null")) {
                        Object o = new JSONTokener(val).nextValue();
                        if (o instanceof String) o = new JSONTokener((String) o).nextValue();
                        JSONObject r = (JSONObject) o;
                        x = (int) (r.getDouble("fx") * w);
                        y = (int) (r.getDouble("fy") * vh);
                        cw = (int) (r.getDouble("fw") * w);
                        chh = (int) (r.getDouble("fh") * vh);
                      }
                    } catch (Throwable ignored) {} // tidak ketemu → pakai potongan manual y/h
                    grab(v, x, y, cw, chh, w, vh, png, fail, done);
                  });
                }, pre.isEmpty() ? 0 : 2500);
              }, Math.max(waitMs, 3000));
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
      boolean ok = done.await(70, TimeUnit.SECONDS);
      ui.post(() -> { if (web != null) { web.stopLoading(); web.loadUrl("about:blank"); } });
      if (!ok) return err("Timeout, halaman terlalu lama dimuat");
      if (fail[0] != null) return err(fail[0]);
      JSONObject out = new JSONObject();
      out.put("ok", true);
      out.put("file", png.getAbsolutePath());
      return out;
    } finally {
      one.release();
    }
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
    s.setLoadWithOverviewMode(false);
    web.setInitialScale(100);
    web.layout(0, 0, 1080, 1920);
  }

  private static JSONObject err(String m) {
    JSONObject o = new JSONObject();
    try { o.put("ok", false); o.put("error", m); } catch (Exception ignored) {}
    return o;
  }
}
