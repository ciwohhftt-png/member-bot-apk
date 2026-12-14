package id.bot.member;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Message;
import android.view.View;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.*;
import android.widget.*;
import java.util.ArrayList;

// Browser yang bisa kamu pakai sendiri dari dalam aplikasi
public class BrowserActivity extends Activity {
  private static final int MAKS_TAB = 8;
  private static final String AWAL = "https://duckduckgo.com/";
  private final ArrayList<WebView> tabs = new ArrayList<>();
  private WebView web; // tab yang sedang tampil
  private FrameLayout wadah;
  private Button tombolTab;
  private EditText bar;
  private ProgressBar bar2;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    // Jalan di proses :bot, folder data WebView sama dengan browser bot → login di sini dipakai bot juga
    try { WebView.setDataDirectorySuffix("bot"); } catch (Throwable ignored) {}
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);

    LinearLayout top = new LinearLayout(this);
    top.setOrientation(LinearLayout.HORIZONTAL);
    Button back = new Button(this); back.setText("◀"); back.setOnClickListener(v -> { if (web.canGoBack()) web.goBack(); });
    bar = new EditText(this);
    bar.setSingleLine(true);
    bar.setHint("Ketik alamat atau kata kunci");
    bar.setImeOptions(EditorInfo.IME_ACTION_GO);
    bar.setOnEditorActionListener((v, id, e) -> { go(); return true; });
    Button reload = new Button(this); reload.setText("⟳"); reload.setOnClickListener(v -> web.reload());
    tombolTab = new Button(this); tombolTab.setOnClickListener(v -> daftarTab());
    Button baru = new Button(this); baru.setText("＋"); baru.setOnClickListener(v -> { WebView w = buatTab(); if (w != null) w.loadUrl(AWAL); });
    top.addView(kecil(back));
    top.addView(bar, new LinearLayout.LayoutParams(0, -2, 1));
    top.addView(kecil(reload));
    top.addView(kecil(tombolTab));
    top.addView(kecil(baru));
    root.addView(top);

    bar2 = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
    bar2.setMax(100);
    root.addView(bar2, new LinearLayout.LayoutParams(-1, 8));

    wadah = new FrameLayout(this);
    root.addView(wadah, new LinearLayout.LayoutParams(-1, 0, 1));
    setContentView(root);
    buatTab().loadUrl(AWAL);
  }

  private Button kecil(Button b) {
    int lebar = (int) (46 * getResources().getDisplayMetrics().density);
    b.setMinWidth(0); b.setMinimumWidth(0); b.setPadding(0, 0, 0, 0);
    b.setLayoutParams(new LinearLayout.LayoutParams(lebar, -2));
    return b;
  }

  private WebView buatTab() {
    if (tabs.size() >= MAKS_TAB) { Toast.makeText(this, "Maksimal " + MAKS_TAB + " tab", Toast.LENGTH_SHORT).show(); return null; }
    WebView w = new WebView(this);
    WebSettings s = w.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setSupportMultipleWindows(true); // link "buka di tab baru" & popup login jadi tab
    s.setUserAgentString(s.getUserAgentString().replace("; wv", ""));
    w.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        String sc = r.getUrl().getScheme();
        return !("http".equals(sc) || "https".equals(sc));
      }
      @Override public void onPageStarted(WebView v, String url, Bitmap f) { if (v == web) bar.setText(url); }
    });
    w.setWebChromeClient(new WebChromeClient() {
      @Override public void onProgressChanged(WebView v, int p) {
        if (v != web) return;
        bar2.setProgress(p);
        bar2.setVisibility(p >= 100 ? View.GONE : View.VISIBLE);
      }
      @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean dariKlik, Message msg) {
        if (!dariKlik) return false; // blokir popup otomatis
        WebView t = buatTab();
        if (t == null) return false;
        ((WebView.WebViewTransport) msg.obj).setWebView(t);
        msg.sendToTarget();
        return true;
      }
      @Override public void onCloseWindow(WebView v) { tutup(tabs.indexOf(v)); }
    });
    tabs.add(w);
    wadah.addView(w, new FrameLayout.LayoutParams(-1, -1));
    tampil(w);
    return w;
  }

  private void tampil(WebView w) {
    web = w;
    for (WebView t : tabs) t.setVisibility(t == w ? View.VISIBLE : View.GONE);
    bar.setText(w.getUrl() == null ? "" : w.getUrl());
    bar2.setVisibility(View.GONE);
    tombolTab.setText("▣" + tabs.size());
  }

  private void tutup(int i) {
    if (i < 0) return;
    WebView w = tabs.remove(i);
    wadah.removeView(w);
    w.destroy();
    if (tabs.isEmpty()) buatTab().loadUrl(AWAL);
    else tampil(w == web ? tabs.get(Math.max(0, i - 1)) : web);
  }

  private void daftarTab() {
    String[] judul = new String[tabs.size()];
    for (int i = 0; i < judul.length; i++) {
      WebView t = tabs.get(i);
      String nama = t.getTitle() == null || t.getTitle().isEmpty() ? "Tab baru" : t.getTitle();
      judul[i] = (t == web ? "● " : "") + (i + 1) + ". " + nama;
    }
    new AlertDialog.Builder(this)
        .setTitle("Tab")
        .setItems(judul, (d, i) -> tampil(tabs.get(i)))
        .setPositiveButton("Tutup tab ini", (d, x) -> tutup(tabs.indexOf(web)))
        .setNegativeButton("Batal", null)
        .show();
  }

  private void go() {
    String t = bar.getText().toString().trim();
    if (t.isEmpty()) return;
    String url;
    if (t.startsWith("http://") || t.startsWith("https://")) url = t;
    else if (t.contains(" ") || !t.contains(".")) url = "https://duckduckgo.com/?q=" + android.net.Uri.encode(t);
    else url = "https://" + t;
    ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(bar.getWindowToken(), 0);
    web.loadUrl(url);
  }

  @Override protected void onPause() {
    CookieManager.getInstance().flush(); // simpan login ke disk
    super.onPause();
  }

  @Override public void onBackPressed() {
    if (web.canGoBack()) web.goBack();
    else if (tabs.size() > 1) tutup(tabs.indexOf(web));
    else super.onBackPressed();
  }

  @Override protected void onDestroy() {
    for (WebView t : tabs) t.destroy();
    super.onDestroy();
  }
}
