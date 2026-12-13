package id.bot.member;

import android.app.*;
import android.content.Intent;
import android.os.*;
import android.webkit.WebView;
import java.io.*;
import java.util.zip.*;

public class BotService extends Service {
  static native int startNode(String script, String log, String home);
  private boolean started;
  private PowerManager.WakeLock lock;

  @Override public void onCreate() {
    super.onCreate();
    try { WebView.setDataDirectorySuffix("bot"); } catch (Throwable ignored) {} // proses :bot beda folder data WebView
  }

  @Override public int onStartCommand(Intent i, int flags, int id) {
    if (Build.VERSION.SDK_INT >= 26)
      getSystemService(NotificationManager.class).createNotificationChannel(
          new NotificationChannel("bot", "Bot", NotificationManager.IMPORTANCE_LOW));
    Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, "bot") : new Notification.Builder(this);
    startForeground(1, b.setContentTitle("Bot sedang jalan").setSmallIcon(android.R.drawable.stat_notify_sync)
        .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
        .setOngoing(true).build());
    if (!started) {
      started = true;
      lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bot:run");
      lock.acquire();
      new Thread(null, () -> {
        File log = new File(getFilesDir(), "bot.log");
        log.delete();
        try {
          note(log, "1. Ekstrak file bot...");
          File dir = new File(getFilesDir(), "bot");
          unzip(dir);
          note(log, "2. Muat mesin Node...");
          System.loadLibrary("c++_shared");
          System.loadLibrary("node");
          System.loadLibrary("botnode");
          try { new WebBridge(this, getFilesDir()).start(); note(log, "3a. Jembatan browser siap"); }
          catch (Throwable e) { note(log, "Jembatan browser GAGAL: " + e); }
          note(log, "3. Jalankan bot...");
          int code = startNode(new File(dir, "main.js").getPath(), log.getPath(), getFilesDir().getPath());
          note(log, "Node berhenti, kode " + code);
        } catch (Throwable e) { note(log, "ERROR: " + android.util.Log.getStackTraceString(e)); }
        stopSelf();
      }, "node", 8L * 1024 * 1024).start();
    }
    return START_STICKY;
  }

  private static void note(File f, String text) {
    try (FileWriter w = new FileWriter(f, true)) { w.write(text + "\n"); } catch (IOException ignored) {}
  }

  // Menimpa kode saja; data/ dan .env tidak ada di zip, jadi tetap aman
  private void unzip(File dir) throws IOException {
    try (ZipInputStream z = new ZipInputStream(getAssets().open("project.zip"))) {
      byte[] buf = new byte[65536];
      for (ZipEntry e; (e = z.getNextEntry()) != null; ) {
        File f = new File(dir, e.getName());
        if (!f.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) continue;
        if (e.isDirectory()) { f.mkdirs(); continue; }
        f.getParentFile().mkdirs();
        try (OutputStream o = new FileOutputStream(f)) {
          for (int n; (n = z.read(buf)) > 0; ) o.write(buf, 0, n);
        }
      }
    }
  }

  @Override public void onDestroy() {
    if (lock != null && lock.isHeld()) lock.release();
    android.os.Process.killProcess(android.os.Process.myPid()); // Node hanya bisa start sekali per proses
  }

  @Override public IBinder onBind(Intent i) { return null; }
}
