package id.bot.member;

import android.app.Activity;
import android.content.Context;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.*;
import android.widget.*;

// Browser yang bisa kamu pakai sendiri dari dalam aplikasi
public class BrowserActivity extends Activity {
  private WebView web;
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
    top.addView(back);
    top.addView(bar, new LinearLayout.LayoutParams(0, -2, 1));
    top.addView(reload);
    root.addView(top);

    bar2 = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
    bar2.setMax(100);
    root.addView(bar2, new LinearLayout.LayoutParams(-1, 8));

    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setUserAgentString(s.getUserAgentString().replace("; wv", ""));
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        String sc = r.getUrl().getScheme();
        return !("http".equals(sc) || "https".equals(sc));
      }
      @Override public void onPageStarted(WebView v, String url, Bitmap f) { bar.setText(url); }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onProgressChanged(WebView v, int p) { bar2.setProgress(p); bar2.setVisibility(p >= 100 ? android.view.View.GONE : android.view.View.VISIBLE); }
    });
    root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
    setContentView(root);
    web.loadUrl("https://duckduckgo.com/");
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
    if (web.canGoBack()) web.goBack(); else super.onBackPressed();
  }

  @Override protected void onDestroy() {
    web.destroy();
    super.onDestroy();
  }
}
