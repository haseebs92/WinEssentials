package com.winessentials.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Google Drive, the same way gdrive.js does it on the PC: sign-in in the browser (OAuth loopback + PKCE), then only
 * the hidden app folder (drive.appdata), where the desktop keeps the encrypted vault. All calls block: run them off
 * the main thread.
 */
final class Drive {
  private Drive() {}
  private static final String SCOPE = "openid email https://www.googleapis.com/auth/drive.appdata";
  private static final String NAME = "vault.cpvault";
  private static String access;
  private static long accessUntil;

  static boolean connected(Context c) { return Vault.prefs(c).contains("gToken"); }
  static String account(Context c) { return Vault.prefs(c).getString("gEmail", ""); }
  static void disconnect(Context c) { Vault.prefs(c).edit().remove("gToken").remove("gEmail").apply(); access = null; }

  static void signIn(Activity a) throws Exception {
    String verifier = rand(32), state = rand(16);
    String challenge = b64url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
    try (ServerSocket ss = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))) {
      String redirect = "http://127.0.0.1:" + ss.getLocalPort();
      Uri url = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
          .appendQueryParameter("client_id", BuildConfig.GOOGLE_ID).appendQueryParameter("redirect_uri", redirect)
          .appendQueryParameter("response_type", "code").appendQueryParameter("scope", SCOPE).appendQueryParameter("state", state)
          .appendQueryParameter("code_challenge", challenge).appendQueryParameter("code_challenge_method", "S256")
          .appendQueryParameter("access_type", "offline").appendQueryParameter("prompt", "consent").build();
      Ui.MAIN.post(() -> a.startActivity(new Intent(Intent.ACTION_VIEW, url)));
      ss.setSoTimeout(5 * 60_000);
      String code = null;
      while (code == null) {
        Socket s;
        try { s = ss.accept(); } catch (SocketTimeoutException e) { throw new Exception("Google sign-in timed out."); }
        try (Socket sock = s) {
          sock.setSoTimeout(10_000);
          String line = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.UTF_8)).readLine();
          OutputStream out = sock.getOutputStream();
          String[] parts = line == null ? new String[0] : line.split(" ");
          Uri u = parts.length > 1 ? Uri.parse("http://x" + parts[1]) : null;
          if (u == null || !"/".equals(u.getPath())) {
            out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
            continue;
          }
          boolean ok = state.equals(u.getQueryParameter("state")) && u.getQueryParameter("code") != null;
          byte[] html = ("<!doctype html><meta name=viewport content='width=device-width'><body style='font:18px sans-serif;margin:40px;text-align:center'>"
              + (ok ? "<p>Signed in.</p><p><a href='winessentials://signed-in' style='display:inline-block;padding:14px 22px;background:#4b5cf0;color:#fff;border-radius:10px;text-decoration:none'>Back to WinEssentials</a></p>"
                    : "<p>Sign-in didn't complete. Go back to WinEssentials and try again.</p>")).getBytes(StandardCharsets.UTF_8);
          out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + html.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
          out.write(html);
          out.flush();
          if (!ok) throw new Exception("access_denied".equals(u.getQueryParameter("error")) ? "Google sign-in was cancelled." : "Google sign-in failed.");
          code = u.getQueryParameter("code");
        }
      }
      JSONObject j = token(a, "grant_type=authorization_code&code=" + enc(code) + "&code_verifier=" + enc(verifier) + "&redirect_uri=" + enc(redirect));
      if (!j.optString("scope").contains("drive.appdata")) throw new Exception("Allow access to the app's own Google Drive folder to sync.");
      String refresh = j.optString("refresh_token");
      if (refresh.isEmpty()) throw new Exception("Google didn't grant offline access. Try again.");
      String email = "Google account";
      try {
        String payload = j.getString("id_token").split("\\.")[1];
        email = new JSONObject(new String(Base64.decode(payload, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP), StandardCharsets.UTF_8)).optString("email", email);
      } catch (Exception ignored) {}
      Vault.prefs(a).edit().putString("gToken", Keys.seal(Keys.STORE, refresh.getBytes(StandardCharsets.UTF_8))).putString("gEmail", email).apply();
    }
  }

  /** Text of the vault file on Drive, or null if there isn't one yet. */
  static String download(Context c) throws Exception {
    String q = "?spaces=appDataFolder&fields=" + enc("files(id)") + "&orderBy=" + enc("modifiedTime desc")
        + "&q=" + enc("name='" + NAME + "' and trashed=false");
    JSONArray files = new JSONObject(get(c, "/drive/v3/files" + q)).optJSONArray("files");
    if (files == null || files.length() == 0) return null;
    return get(c, "/drive/v3/files/" + files.getJSONObject(0).getString("id") + "?alt=media");
  }

  private static String get(Context c, String path) throws Exception {
    for (int attempt = 0; ; attempt++) {
      HttpURLConnection h = (HttpURLConnection) new URL("https://www.googleapis.com" + path).openConnection();
      h.setConnectTimeout(20_000);
      h.setReadTimeout(60_000);
      h.setRequestProperty("Authorization", "Bearer " + accessToken(c));
      int code = h.getResponseCode();
      if (code == 401 && attempt == 0) { access = null; continue; }
      if (code != 200) throw new Exception("Google Drive error " + code + ".");
      return readAll(h.getInputStream());
    }
  }

  private static synchronized String accessToken(Context c) throws Exception {
    if (access != null && System.currentTimeMillis() < accessUntil) return access;
    String sealed = Vault.prefs(c).getString("gToken", null);
    if (sealed == null) throw new Exception("Google Drive isn't connected.");
    String refresh = new String(Keys.open(Keys.STORE, sealed), StandardCharsets.UTF_8);
    token(c, "grant_type=refresh_token&refresh_token=" + enc(refresh));
    return access;
  }

  private static JSONObject token(Context c, String form) throws Exception {
    HttpURLConnection h = (HttpURLConnection) new URL("https://oauth2.googleapis.com/token").openConnection();
    h.setConnectTimeout(20_000);
    h.setReadTimeout(20_000);
    h.setDoOutput(true);
    h.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
    try (OutputStream o = h.getOutputStream()) {
      o.write((form + "&client_id=" + enc(BuildConfig.GOOGLE_ID) + "&client_secret=" + enc(BuildConfig.GOOGLE_SECRET)).getBytes(StandardCharsets.UTF_8));
    }
    int code = h.getResponseCode();
    JSONObject j;
    try { j = new JSONObject(readAll(code < 400 ? h.getInputStream() : h.getErrorStream())); } catch (Exception e) { j = new JSONObject(); }
    if (code >= 400) {
      if ("invalid_grant".equals(j.optString("error"))) { disconnect(c); throw new Exception("Google sign-in expired or was revoked. Connect Google Drive again."); }
      throw new Exception("Google sign-in failed: " + j.optString("error_description", j.optString("error", "" + code)));
    }
    access = j.getString("access_token");
    accessUntil = System.currentTimeMillis() + (j.optLong("expires_in", 3600) - 60) * 1000;
    return j;
  }

  private static String readAll(InputStream in) throws Exception {
    try (InputStream i = in) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      for (int n; (n = i.read(buf)) > 0; ) out.write(buf, 0, n);
      return out.toString("UTF-8");
    }
  }

  private static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }
  private static String b64url(byte[] b) { return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP); }
  private static String rand(int n) { byte[] b = new byte[n]; new SecureRandom().nextBytes(b); return b64url(b); }
}
