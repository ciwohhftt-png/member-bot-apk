package id.bot.member;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class MainActivity extends Activity {
  private final Handler handler = new Handler(Looper.getMainLooper());
  private TextView log;
  private EditText env;

  @Override protected void onCreate(Bundle s) {
    super.onCreate(s);
    if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(32, 32, 32, 32);
    env = new EditText(this);
    env.setHint("Tempel isi .env di sini");
    env.setMinLines(5);
    env.setMaxLines(8);
    env.setText(read(envFile()));
    root.addView(env);
    button(root, "Simpan & Jalankan", () -> {
      try {
        envFile().getParentFile().mkdirs();
        try (OutputStream o = new FileOutputStream(envFile())) { o.write(env.getText().toString().getBytes(StandardCharsets.UTF_8)); }
      } catch (IOException e) { Toast.makeText(this, "Gagal simpan", Toast.LENGTH_LONG).show(); return; }
      stopService(new Intent(this, BotService.class));
      handler.postDelayed(() -> {
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(new Intent(this, BotService.class));
        else startService(new Intent(this, BotService.class));
      }, 1500);
    });
    button(root, "Stop", () -> stopService(new Intent(this, BotService.class)));
    button(root, "Izinkan jalan tanpa batas baterai", () ->
        startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))));
    log = new TextView(this);
    log.setTextIsSelectable(true);
    ScrollView scroll = new ScrollView(this);
    scroll.addView(log);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    setContentView(root);
  }

  private final Runnable refresh = new Runnable() {
    public void run() {
      String t = read(new File(getFilesDir(), "bot.log"));
      log.setText(exitInfo() + (t.length() > 4000 ? t.substring(t.length() - 4000) : t));
      handler.postDelayed(this, 2000);
    }
  };

  @Override protected void onResume() { super.onResume(); handler.post(refresh); }
  @Override protected void onPause() { super.onPause(); handler.removeCallbacks(refresh); }

  // Catatan Android soal kenapa proses bot terakhir mati (Android 11 ke atas)
  private String exitInfo() {
    if (Build.VERSION.SDK_INT < 30) return "";
    for (android.app.ApplicationExitInfo i : getSystemService(android.app.ActivityManager.class)
        .getHistoricalProcessExitReasons(null, 0, 10)) {
      if (i.getProcessName().endsWith(":bot"))
        return "Terakhir mati: alasan=" + i.getReason() + " status=" + i.getStatus() + " " + i.getDescription()
            + " (" + new java.util.Date(i.getTimestamp()) + ")\n\n";
    }
    return "";
  }

  private File envFile() { return new File(getFilesDir(), "bot/.env"); }

  private static String read(File f) {
    try { return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8); }
    catch (Exception e) { return ""; }
  }

  private void button(LinearLayout root, String text, Runnable action) {
    Button b = new Button(this);
    b.setText(text);
    b.setOnClickListener(v -> action.run());
    root.addView(b);
  }
}
