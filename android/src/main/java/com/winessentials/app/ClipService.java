package com.winessentials.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/**
 * Shared clipboard: keeps one connection to the PC (GET /clip, a server-sent event stream) while on the same Wi-Fi,
 * and puts text copied on the PC straight onto this phone's clipboard, ready to paste anywhere. Runs as a
 * foreground service (Android requires the notification) so the system doesn't stop it. Reconnects with backoff,
 * and right away when the phone joins a network.
 */
public final class ClipService extends Service {
  private static final String CHANNEL = "clip";
  private volatile boolean running;
  private volatile HttpURLConnection conn;
  private Thread thread;
  private final Object wake = new Object();
  private ConnectivityManager.NetworkCallback net;
  private String lastText, status = "";

  static boolean enabled(Context c) { return Vault.prefs(c).getBoolean("clip", true); }

  static void start(Context c) {
    if (!PcLink.paired(c) || !enabled(c)) return;
    Intent i = new Intent(c, ClipService.class);
    try { if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i); } catch (Exception ignored) {} // e.g. not allowed from the background
  }
  static void stop(Context c) { c.stopService(new Intent(c, ClipService.class)); }

  @Override public IBinder onBind(Intent i) { return null; }

  @Override public void onCreate() {
    super.onCreate();
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationChannel ch = new NotificationChannel(CHANNEL, "Shared clipboard", NotificationManager.IMPORTANCE_MIN);
      ch.setDescription("Shown while your phone is linked to the PC for copy and paste.");
      ch.setShowBadge(false);
      getSystemService(NotificationManager.class).createNotificationChannel(ch);
    }
    show("Looking for " + PcLink.pcName(this) + "…");
    if (Build.VERSION.SDK_INT >= 24) {
      net = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network n) { synchronized (wake) { wake.notifyAll(); } } // back on Wi-Fi: retry now
      };
      try { getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(net); } catch (Exception ignored) {}
    }
  }

  private void show(String text) {
    if (text.equals(status)) return;
    status = text;
    Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL) : new Notification.Builder(this);
    b.setSmallIcon(R.drawable.ic_copy).setContentTitle("Shared clipboard").setContentText(text).setOngoing(true).setShowWhen(false)
        .setColor(Ui.color(this, R.color.accent))
        .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE));
    if (Build.VERSION.SDK_INT >= 29) startForeground(1, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
    else startForeground(1, b.build());
  }

  @Override public int onStartCommand(Intent intent, int flags, int id) {
    if (!PcLink.paired(this) || !enabled(this)) { stopSelf(); return START_NOT_STICKY; }
    if (thread == null) {
      running = true;
      thread = new Thread(this::loop, "clip");
      thread.start();
    }
    return START_STICKY;
  }

  @Override public void onDestroy() {
    running = false;
    HttpURLConnection h = conn;
    if (h != null) h.disconnect();
    if (thread != null) thread.interrupt();
    if (net != null) try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(net); } catch (Exception ignored) {}
    super.onDestroy();
  }

  private void loop() {
    long backoff = 2000;
    while (running && PcLink.paired(this)) {
      try {
        listen();
        backoff = 2000;
      } catch (Exception e) {
        if (!running) return;
        String why = e instanceof IOException ? "Waiting for " + PcLink.pcName(this) + " on this Wi-Fi" : e.getMessage();
        Ui.MAIN.post(() -> show(why == null ? "Not connected" : why));
      }
      synchronized (wake) { try { wake.wait(backoff); } catch (InterruptedException e) { return; } }
      backoff = Math.min(backoff * 2, 60_000);
    }
    stopSelf();
  }

  /** One connection: at the last known address, or wherever the PC answers on this Wi-Fi. Returns when it drops. */
  private void listen() throws Exception {
    String host = Vault.prefs(this).getString("pcHost", "");
    HttpURLConnection h;
    try {
      h = connect(host);
    } catch (IOException e) {
      h = null;
      for (String other : PcLink.find()) {
        if (other.equals(host)) continue;
        try { h = connect(other); Vault.prefs(this).edit().putString("pcHost", other).apply(); break; } catch (IOException ignored) {}
      }
      if (h == null) throw e;
    }
    conn = h;
    byte[] key = PcLink.clipKey(this);
    Ui.MAIN.post(() -> show("Linked to " + PcLink.pcName(this) + " · copy on the PC, paste here"));
    try (BufferedReader in = new BufferedReader(new InputStreamReader(h.getInputStream(), StandardCharsets.UTF_8))) {
      for (String line; running && (line = in.readLine()) != null; ) {
        if (!line.startsWith("data: ")) continue;
        JSONObject m = decrypt(key, line.substring(6));
        if (m == null) continue;
        if (m.has("img")) { // an image: saved where ClipProvider serves it, then put on the clipboard as a content:// link
          android.net.Uri uri = ClipProvider.save(this, Base64.decode(m.getString("img"), Base64.DEFAULT));
          Ui.MAIN.post(() -> {
            lastText = null; // the same text copied after this image still arrives
            ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newUri(getContentResolver(), "Image from PC", uri));
          });
        } else {
          String text = m.optString("t", null);
          if (text != null) Ui.MAIN.post(() -> paste(text));
        }
      }
    } finally {
      h.disconnect();
      conn = null;
    }
    throw new IOException("closed");
  }

  private HttpURLConnection connect(String host) throws Exception {
    if (host.isEmpty()) throw new IOException("no address");
    HttpURLConnection h = PcLink.open(this, host, "/clip", 70_000); // the PC pings every 25 s; silence means the link died
    int code = h.getResponseCode();
    if (code == 401) { PcLink.forget(this); throw new Exception("This phone isn't connected to the PC anymore. Connect it again in the app."); }
    if (code != 200) throw new IOException("PC answered " + code);
    return h;
  }

  private static JSONObject decrypt(byte[] key, String msg) {
    try {
      String[] p = msg.split("\\.");
      Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
      c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, Base64.decode(p[0], Base64.DEFAULT)));
      return new JSONObject(new String(c.doFinal(Base64.decode(p[1], Base64.DEFAULT)), StandardCharsets.UTF_8));
    } catch (Exception e) {
      return null; // not from our PC: ignore
    }
  }

  private void paste(String text) {
    if (text.equals(lastText)) return;
    lastText = text;
    ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("From PC", text));
  }

}
