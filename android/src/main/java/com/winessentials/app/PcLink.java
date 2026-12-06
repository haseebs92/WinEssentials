package com.winessentials.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONObject;

/**
 * Wi-Fi link to WinEssentials on the PC (phone-link.js there): find it by UDP broadcast, pair with the 6-digit code
 * (ECDH + code-bound key; we prove the code first, then the PC proves it back), then fetch the encrypted vault with
 * HMAC-signed requests. Blocking calls: run off the main thread.
 */
final class PcLink {
  private PcLink() {}
  static final int PORT = 47321;

  static boolean paired(Context c) { return Vault.prefs(c).contains("pcKey"); }
  static String pcName(Context c) { return Vault.prefs(c).getString("pcName", "your PC"); }
  static void forget(Context c) { Vault.prefs(c).edit().remove("pcKey").remove("pcId").remove("pcHost").remove("pcName").remove("pcEtag").apply(); }

  /** PCs answering on this Wi-Fi: their IP addresses. */
  static List<String> find() throws Exception {
    List<String> hosts = new ArrayList<>();
    try (DatagramSocket s = new DatagramSocket()) {
      s.setBroadcast(true);
      s.setSoTimeout(300);
      byte[] hello = "WINESSENTIALS?".getBytes(StandardCharsets.US_ASCII);
      long end = System.currentTimeMillis() + 1800;
      for (int round = 0; System.currentTimeMillis() < end; round++) {
        if (round < 3) s.send(new DatagramPacket(hello, hello.length, InetAddress.getByName("255.255.255.255"), PORT));
        byte[] buf = new byte[256];
        DatagramPacket p = new DatagramPacket(buf, buf.length);
        try { s.receive(p); } catch (SocketTimeoutException e) { continue; }
        String msg = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8);
        String host = p.getAddress().getHostAddress();
        if (msg.startsWith("WINESSENTIALS ") && !hosts.contains(host)) hosts.add(host);
      }
    }
    return hosts;
  }

  static void pair(Context c, String host, String code) throws Exception {
    KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
    g.initialize(new ECGenParameterSpec("secp256r1"));
    KeyPair kp = g.generateKeyPair();
    String pub = b64(kp.getPublic().getEncoded()); // X.509 SPKI, as Node exports it
    JSONObject r = post(host, "/pair", new JSONObject().put("pub", pub).put("name", Build.MANUFACTURER + " " + Build.MODEL));
    PublicKey pcPub = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.decode(r.getString("pub"), Base64.DEFAULT)));
    KeyAgreement ka = KeyAgreement.getInstance("ECDH");
    ka.init(kp.getPrivate());
    ka.doPhase(pcPub, true);
    byte[] key = hkdf(ka.generateSecret(), code.getBytes(StandardCharsets.US_ASCII), "winessentials-pair");
    String id = r.getString("id"), transcript = pub + "|" + r.getString("pub") + "|" + id;
    JSONObject ok = post(host, "/pair/confirm", new JSONObject().put("id", id).put("proof", hmac(key, "phone|" + transcript)));
    if (!MessageDigest.isEqual(ok.optString("proof").getBytes(StandardCharsets.US_ASCII), hmac(key, "pc|" + transcript).getBytes(StandardCharsets.US_ASCII)))
      throw new Exception("That device didn't prove it's your PC. Try again.");
    Vault.prefs(c).edit().putString("pcKey", Keys.seal(Keys.STORE, key)).putString("pcId", id).putString("pcHost", host)
        .putString("pcName", ok.optString("pc", "your PC")).remove("pcEtag").apply();
  }

  /** The vault file's text, or null when it hasn't changed since the last download. Finds the PC again if its address changed. */
  static String download(Context c) throws Exception { return exchange(c, false); }

  /** Sends this phone's vault file (with its edits); the PC merges it and answers with the merged file. */
  static String upload(Context c) throws Exception { return exchange(c, true); }

  private static String exchange(Context c, boolean up) throws Exception {
    SharedPreferences p = Vault.prefs(c);
    String host = p.getString("pcHost", "");
    try {
      return get(c, host, up);
    } catch (java.io.IOException e) { // not reachable at the old address: look for it on this Wi-Fi
      for (String h : find()) {
        if (h.equals(host)) continue;
        try { String t = get(c, h, up); p.edit().putString("pcHost", h).apply(); return t; } catch (java.io.IOException ignored) {}
      }
      throw new Exception("Couldn't reach " + pcName(c) + ". Make sure it's on, WinEssentials is running, and you're on the same Wi-Fi.");
    }
  }

  static HttpURLConnection open(Context c, String host, String path, int readTimeout) throws Exception { return open(c, host, "GET", path, readTimeout); }

  /** A request to the PC signed with the paired key (HMAC of method, path and time). */
  static HttpURLConnection open(Context c, String host, String method, String path, int readTimeout) throws Exception {
    SharedPreferences p = Vault.prefs(c);
    byte[] key = Keys.open(Keys.STORE, p.getString("pcKey", ""));
    long t = System.currentTimeMillis();
    HttpURLConnection h = (HttpURLConnection) new URL("http://" + host + ":" + PORT + path).openConnection();
    h.setConnectTimeout(4000);
    h.setReadTimeout(readTimeout);
    h.setRequestProperty("X-Device", p.getString("pcId", ""));
    h.setRequestProperty("X-Time", String.valueOf(t));
    h.setRequestMethod(method);
    h.setRequestProperty("X-Auth", hmac(key, method + " " + path + " " + t));
    return h;
  }

  /** Key for clipboard messages: HKDF(paired key, no salt, "winessentials-clip"), as phone-link.js derives it. */
  static byte[] clipKey(Context c) throws Exception {
    return hkdf(Keys.open(Keys.STORE, Vault.prefs(c).getString("pcKey", "")), new byte[32], "winessentials-clip");
  }

  private static String get(Context c, String host, boolean up) throws Exception {
    SharedPreferences p = Vault.prefs(c);
    HttpURLConnection h = open(c, host, up ? "POST" : "GET", "/vault", 30_000);
    String etag = p.getString("pcEtag", null);
    if (up) {
      byte[] body = Vault.read(c).toString().getBytes(StandardCharsets.UTF_8);
      h.setDoOutput(true);
      h.setFixedLengthStreamingMode(body.length);
      h.setRequestProperty("Content-Type", "application/json");
      try (OutputStream o = h.getOutputStream()) { o.write(body); }
    } else if (etag != null && Vault.exists(c)) h.setRequestProperty("If-None-Match", etag);
    int code = h.getResponseCode();
    if (code == 304) return null;
    if (code != 200) {
      String err = "";
      try { err = new JSONObject(readAll(h.getErrorStream())).optString("error"); } catch (Exception ignored) {}
      if (code == 401) forget(c);
      throw new Exception(err.isEmpty() ? "The PC answered with error " + code + "." : err);
    }
    String text = readAll(h.getInputStream());
    // a merge reply is the PC's file as it is now: its ETag is the hash the PC would send for it
    String tag = up ? "\"" + b64(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8))) + "\"" : h.getHeaderField("ETag");
    p.edit().putString("pcEtagNext", tag).apply();
    return text;
  }

  /** Call after the downloaded file was saved, so the next sync can skip an unchanged vault. */
  static void saved(Context c) {
    SharedPreferences p = Vault.prefs(c);
    p.edit().putString("pcEtag", p.getString("pcEtagNext", null)).apply();
  }

  private static JSONObject post(String host, String path, JSONObject body) throws Exception {
    HttpURLConnection h = (HttpURLConnection) new URL("http://" + host + ":" + PORT + path).openConnection();
    h.setConnectTimeout(4000);
    h.setReadTimeout(15_000);
    h.setDoOutput(true);
    h.setRequestProperty("Content-Type", "application/json");
    try (OutputStream o = h.getOutputStream()) { o.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
    int code = h.getResponseCode();
    JSONObject j = new JSONObject(readAll(code < 400 ? h.getInputStream() : h.getErrorStream()));
    if (code != 200) throw new Exception(j.optString("error", "The PC answered with error " + code + "."));
    return j;
  }

  /** HKDF-SHA256 (RFC 5869) for one 32-byte block, matching Node's crypto.hkdfSync. */
  private static byte[] hkdf(byte[] ikm, byte[] salt, String info) throws Exception {
    Mac m = Mac.getInstance("HmacSHA256");
    m.init(new SecretKeySpec(salt, "HmacSHA256"));
    byte[] prk = m.doFinal(ikm);
    m.init(new SecretKeySpec(prk, "HmacSHA256"));
    m.update(info.getBytes(StandardCharsets.US_ASCII));
    m.update((byte) 1);
    return m.doFinal();
  }

  private static String hmac(byte[] key, String text) throws Exception {
    Mac m = Mac.getInstance("HmacSHA256");
    m.init(new SecretKeySpec(key, "HmacSHA256"));
    return b64(m.doFinal(text.getBytes(StandardCharsets.UTF_8)));
  }

  private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }

  private static String readAll(InputStream in) throws Exception {
    try (InputStream i = in) {
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      byte[] buf = new byte[16384];
      for (int n; (n = i.read(buf)) > 0; ) out.write(buf, 0, n);
      return out.toString("UTF-8");
    }
  }
}
