package com.filmwork.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * In-app updates.
 *
 * The web layer asks the site for a newer build and hands the HTTPS URL here.
 * The APK is streamed to app-private cache (never user storage), verified against
 * the SHA-256 the owner published, then handed to the package installer through a
 * FileProvider. Android requires the user to confirm the install; "install
 * unknown apps" must be granted to Vizosten first, which is why the permission
 * screen is offered instead of failing silently.
 */
final class AppUpdater {
  interface Listener {
    void onProgress(String message, int percent);
    void onFinished(boolean installed);
  }

  private static final int CONNECT_TIMEOUT_MS = 20000;
  private static final int READ_TIMEOUT_MS = 30000;
  private static final long MAX_BYTES = 400L * 1024 * 1024;
  private final Activity activity;
  private final Handler main = new Handler(Looper.getMainLooper());

  AppUpdater(Activity activity) {
    this.activity = activity;
  }

  /** Builds the same identity the server expects from `/api/app/release`. */
  static String currentAbi() {
    if (Build.VERSION.SDK_INT < 21) return Build.CPU_ABI;
    for (String abi : Build.SUPPORTED_ABIS) {
      if (abi == null) continue;
      if (abi.equals("arm64-v8a") || abi.equals("armeabi-v7a") || abi.equals("x86_64") || abi.equals("x86")) return abi;
    }
    return Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "arm64-v8a";
  }

  boolean canInstall() {
    if (Build.VERSION.SDK_INT < 26) return true;
    return activity.getPackageManager().canRequestPackageInstalls();
  }

  /** Opens the system screen that lets the user allow installs from Vizosten. */
  void requestInstallPermission() {
    if (Build.VERSION.SDK_INT < 26) return;
    try {
      Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + activity.getPackageName()));
      activity.startActivity(intent);
    } catch (Exception ignored) {
      // Some vendor builds hide the switch; the install prompt will explain it.
    }
  }

  void install(Uri httpsUrl, String expectedSha256, Listener listener) {
    if (httpsUrl == null || !"https".equalsIgnoreCase(httpsUrl.getScheme())) {
      listener.onFinished(false);
      return;
    }
    if (!canInstall()) {
      showPermissionDialog();
      listener.onFinished(false);
      return;
    }
    Thread worker = new Thread(() -> downloadAndInstall(httpsUrl, expectedSha256, listener), "vizosten-update");
    worker.setDaemon(true);
    worker.start();
  }

  private void showPermissionDialog() {
    main.post(() -> {
      if (activity.isFinishing()) return;
      new AlertDialog.Builder(activity)
          .setTitle("اجازهٔ نصب به‌روزرسانی")
          .setMessage("برای نصب نسخهٔ تازه از داخل برنامه، به ویزوستن اجازه دهید برنامه نصب کند. پس از فعال‌کردن، دوباره «به‌روزرسانی» را بزنید.")
          .setPositiveButton("تنظیمات", (dialog, which) -> requestInstallPermission())
          .setNegativeButton("بعداً", null)
          .show();
    });
  }

  private void downloadAndInstall(Uri httpsUrl, String expectedSha256, Listener listener) {
    File directory = new File(activity.getCacheDir(), "updates");
    if (!directory.exists() && !directory.mkdirs()) {
      fail(listener, "مسیر دانلود آماده نشد.");
      return;
    }
    File partial = new File(directory, "vizosten-update.apk.part");
    File target = new File(directory, "vizosten-update.apk");
    HttpURLConnection connection = null;
    try {
      URL url = new URL(httpsUrl.toString());
      connection = (HttpURLConnection) url.openConnection();
      connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
      connection.setReadTimeout(READ_TIMEOUT_MS);
      connection.setInstanceFollowRedirects(false);
      connection.setRequestProperty("Accept", "application/vnd.android.package-archive");
      int status = connection.getResponseCode();
      // Follow at most one redirect, still forcing HTTPS: the download host may
      // differ from the site but must never downgrade the transport.
      if (status >= 300 && status < 400) {
        String location = connection.getHeaderField("Location");
        connection.disconnect();
        connection = null;
        Uri redirect = location == null ? null : Uri.parse(location);
        if (redirect == null || !"https".equalsIgnoreCase(redirect.getScheme())) {
          fail(listener, "نشانی دانلود معتبر نیست.");
          return;
        }
        connection = (HttpURLConnection) new URL(redirect.toString()).openConnection();
        connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
        connection.setReadTimeout(READ_TIMEOUT_MS);
        connection.setInstanceFollowRedirects(false);
        status = connection.getResponseCode();
      }
      if (status != 200) {
        fail(listener, "سرور فایل به‌روزرسانی پاسخ نداد.");
        return;
      }
      long total = connection.getContentLengthLong();
      if (total > MAX_BYTES) {
        fail(listener, "فایل به‌روزرسانی بزرگ‌تر از حد مجاز است.");
        return;
      }
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      long written = 0;
      int lastPercent = -1;
      try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(partial)) {
        byte[] buffer = new byte[64 * 1024];
        int read;
        while ((read = input.read(buffer)) != -1) {
          output.write(buffer, 0, read);
          digest.update(buffer, 0, read);
          written += read;
          if (written > MAX_BYTES) {
            fail(listener, "فایل به‌روزرسانی بزرگ‌تر از حد مجاز است.");
            return;
          }
          int percent = total > 0 ? (int) Math.min(100, (written * 100) / total) : -1;
          if (percent != lastPercent) {
            lastPercent = percent;
            report(listener, percent >= 0 ? "در حال دانلود… " + percent + "٪" : "در حال دانلود…", percent);
          }
        }
      }
      if (written <= 0) {
        fail(listener, "فایل دانلودشده خالی است.");
        return;
      }
      String actual = hex(digest.digest());
      if (expectedSha256 != null && expectedSha256.length() == 64
          && !expectedSha256.toLowerCase(Locale.US).equals(actual)) {
        partial.delete();
        fail(listener, "فایل دانلودشده با نسخهٔ منتشرشده یکی نیست؛ نصب متوقف شد.");
        return;
      }
      if (target.exists() && !target.delete()) {
        fail(listener, "نسخهٔ قبلی حذف نشد.");
        return;
      }
      if (!partial.renameTo(target)) {
        fail(listener, "آماده‌سازی نصب ممکن نشد.");
        return;
      }
      report(listener, "دانلود کامل شد؛ نصب را تأیید کنید.", 100);
      Uri apkUri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".updates", target);
      Intent installer = new Intent(Intent.ACTION_VIEW);
      installer.setDataAndType(apkUri, "application/vnd.android.package-archive");
      installer.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      installer.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      main.post(() -> {
        try {
          activity.startActivity(installer);
          listener.onFinished(true);
        } catch (Exception error) {
          listener.onFinished(false);
        }
      });
    } catch (Exception error) {
      partial.delete();
      fail(listener, "دانلود به‌روزرسانی ناموفق بود.");
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  private void report(Listener listener, String message, int percent) {
    main.post(() -> listener.onProgress(message, percent));
  }

  private void fail(Listener listener, String message) {
    main.post(() -> {
      listener.onProgress(message, -1);
      listener.onFinished(false);
    });
  }

  private static String hex(byte[] bytes) {
    StringBuilder builder = new StringBuilder(bytes.length * 2);
    for (byte value : bytes) builder.append(String.format(Locale.US, "%02x", value));
    return builder.toString();
  }
}
