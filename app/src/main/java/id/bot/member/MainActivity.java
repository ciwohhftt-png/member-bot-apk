package id.bot.member;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class MainActivity extends Activity {
  private static final int GREEN = 0xFF2E7D32, RED = 0xFFC62828, GREY = 0xFF546E7A, AMBER = 0xFFEF8F00;

  private final Handler handler = new Handler(Looper.getMainLooper());
  private TextView status, log;
  private ScrollView scroll;
  private EditText env;
  private Button startButton, stopButton, batteryButton;
  private boolean starting, stopping;
  private long startDeadline;

  @Override protected void onCreate(Bundle s) {
    super.onCreate(s);
    if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setPadding(dp(16), dp(12), dp(16), dp(12));

    status = new TextView(this);
    status.setTextSize(18);
    status.setTypeface(Typeface.DEFAULT_BOLD);
    status.setGravity(Gravity.CENTER);
    status.setPadding(0, dp(4), 0, dp(8));
    root.addView(status);

    env = new EditText(this);
    env.setHint("Tempel isi .env di sini");
    env.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
    env.setTypeface(Typeface.MONOSPACE);
    env.setTextSize(12);
    env.setGravity(Gravity.TOP);
    env.setMinLines(4);
    env.setMaxLines(7);
    env.setText(read(envFile()));
    root.addView(env);

    startButton = button(root, "▶  Simpan & Jalankan", GREEN, this::onStartClick);
    stopButton = button(root, "■  Stop", RED, this::onStopClick);
    batteryButton = button(root, "Izinkan jalan tanpa batas baterai", GREY, this::onBatteryClick);
    button(root, "🌐  Buka Browser (login dipakai bot)", GREY, () -> startActivity(new Intent(this, BrowserActivity.class)));

    log = new TextView(this);
    log.setTextIsSelectable(true);
    log.setTypeface(Typeface.MONOSPACE);
    log.setTextSize(12);
    scroll = new ScrollView(this);
    scroll.addView(log);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    setContentView(root);
  }

  /* ───────── Tombol ───────── */

  private void onStartClick() {
    hideKeyboard();
    String text = env.getText().toString();
    String missing = missingKeys(text);
    if (!missing.isEmpty()) { toast("Belum diisi: " + missing); return; }
    try {
      envFile().getParentFile().mkdirs();
      try (OutputStream o = new FileOutputStream(envFile())) { o.write(text.getBytes(StandardCharsets.UTF_8)); }
    } catch (IOException e) { toast("Gagal menyimpan .env"); return; }

    starting = true;
    setStoppedByUser(false);
    update();
    toast("Tersimpan. Menyalakan bot...");
    stopBot(() -> {
      logFile().delete();
      try {
        Intent service = new Intent(this, BotService.class);
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(service);
        else startService(service);
        startDeadline = SystemClock.elapsedRealtime() + 8000;
      } catch (RuntimeException e) {
        starting = false;
        toast("Gagal menjalankan: " + e.getMessage());
      }
      update();
    });
  }

  private void onStopClick() {
    hideKeyboard();
    stopping = true;
    starting = false;
    setStoppedByUser(true);
    update();
    stopBot(() -> {
      stopping = false;
      toast("Bot berhenti");
      update();
    });
  }

  private void onBatteryClick() {
    Uri app = Uri.parse("package:" + getPackageName());
    Intent first = batteryAllowed()
        ? new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
        : new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app);
    if (batteryAllowed()) toast("Sudah diizinkan. Cek juga Autostart di info aplikasi.");
    try {
      startActivity(first);
    } catch (RuntimeException e) {
      try {
        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app));
      } catch (RuntimeException e2) {
        toast("Buka Pengaturan > Aplikasi > Member Bot > Baterai");
      }
    }
  }

  /* ───────── Proses bot ───────── */

  // PID proses ":bot" kalau masih hidup, atau 0
  private int botPid() {
    ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
    java.util.List<ActivityManager.RunningAppProcessInfo> list = am.getRunningAppProcesses();
    if (list != null)
      for (ActivityManager.RunningAppProcessInfo p : list)
        if (p.processName.endsWith(":bot")) return p.pid;
    return 0;
  }

  // Hentikan service lalu tunggu prosesnya benar-benar mati (Node hanya bisa start sekali per proses)
  private void stopBot(Runnable then) {
    stopService(new Intent(this, BotService.class));
    waitStopped(0, then);
  }

  private void waitStopped(int tries, Runnable then) {
    int pid = botPid();
    if (pid == 0 || tries >= 20) { handler.postDelayed(then, 300); return; }
    if (tries == 6) android.os.Process.killProcess(pid); // bandel: matikan paksa
    handler.postDelayed(() -> waitStopped(tries + 1, then), 250);
  }

  /* ───────── Tampilan ───────── */

  private final Runnable refresh = new Runnable() {
    public void run() {
      update();
      handler.postDelayed(this, 1000);
    }
  };

  private void update() {
    boolean running = botPid() != 0;
    String text = read(logFile());
    if (starting && startDeadline != 0 && (running || SystemClock.elapsedRealtime() > startDeadline)) {
      starting = false;
      startDeadline = 0;
    }

    if (stopping) show("Menghentikan...", AMBER);
    else if (starting) show("Memulai...", AMBER);
    else if (!running) show("● Berhenti", RED);
    else if (text.contains("Online sebagai")) show("● Online", GREEN);
    else show("● Jalan, menyambung ke Discord...", AMBER);

    enable(startButton, !starting && !stopping);
    enable(stopButton, !stopping && (running || starting));
    batteryButton.setText(batteryAllowed() ? "✓ Baterai sudah tanpa batas" : "Izinkan jalan tanpa batas baterai");

    String shown = (running || stoppedByUser() ? "" : exitInfo())
        + (text.length() > 4000 ? text.substring(text.length() - 4000) : text);
    if (!shown.contentEquals(log.getText()) && !log.hasSelection()) {
      boolean atBottom = scroll.getScrollY() + scroll.getHeight() >= log.getHeight() - dp(40);
      log.setText(shown);
      if (atBottom) scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
    }
  }

  private void show(String text, int color) {
    status.setText(text);
    status.setTextColor(color);
  }

  private void enable(Button b, boolean on) {
    b.setEnabled(on);
    b.setAlpha(on ? 1f : 0.4f);
  }

  private Button button(LinearLayout root, String text, int color, Runnable action) {
    Button b = new Button(this);
    b.setText(text);
    b.setAllCaps(false);
    b.setTextSize(16);
    b.setTextColor(Color.WHITE);
    b.setMinHeight(dp(50));
    GradientDrawable shape = new GradientDrawable();
    shape.setColor(color);
    shape.setCornerRadius(dp(10));
    b.setBackground(new RippleDrawable(ColorStateList.valueOf(0x66FFFFFF), shape, null));
    b.setOnClickListener(v -> action.run());
    LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, -2);
    p.topMargin = dp(8);
    root.addView(b, p);
    return b;
  }

  @Override protected void onResume() { super.onResume(); handler.post(refresh); }
  @Override protected void onPause() { super.onPause(); handler.removeCallbacks(refresh); }

  /* ───────── Bantuan ───────── */

  private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

  private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show(); }

  private void hideKeyboard() {
    env.clearFocus();
    ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(env.getWindowToken(), 0);
  }

  private boolean batteryAllowed() {
    return ((PowerManager) getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName());
  }

  private boolean stoppedByUser() { return getPreferences(MODE_PRIVATE).getBoolean("stopped", false); }

  private void setStoppedByUser(boolean value) {
    getPreferences(MODE_PRIVATE).edit().putBoolean("stopped", value).apply();
  }

  private static String missingKeys(String text) {
    StringBuilder out = new StringBuilder();
    for (String key : new String[]{"DISCORD_TOKEN", "CLIENT_ID", "GUILD_ID", "OWNER_ID", "MEMBER_ROLE_ID"}) {
      if (!java.util.regex.Pattern.compile("(?m)^[ \\t]*" + key + "[ \\t]*=[ \\t]*\\S").matcher(text).find())
        out.append(out.length() == 0 ? "" : ", ").append(key);
    }
    return out.toString();
  }

  // Catatan Android soal kenapa proses bot terakhir mati (Android 11 ke atas)
  private String exitInfo() {
    if (Build.VERSION.SDK_INT < 30) return "";
    for (android.app.ApplicationExitInfo i : getSystemService(ActivityManager.class)
        .getHistoricalProcessExitReasons(null, 0, 10)) {
      if (i.getProcessName().endsWith(":bot"))
        return "Terakhir mati: alasan=" + i.getReason() + " status=" + i.getStatus() + " " + i.getDescription()
            + " (" + new java.util.Date(i.getTimestamp()) + ")\n\n";
    }
    return "";
  }

  private File envFile() { return new File(getFilesDir(), "bot/.env"); }

  private File logFile() { return new File(getFilesDir(), "bot.log"); }

  private static String read(File f) {
    try { return new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8); }
    catch (Exception e) { return ""; }
  }
}
