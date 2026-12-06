package com.winessentials.app;

import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** TOTP (RFC 6238) from a base32 key or an otpauth:// URI, like totp.js on the desktop. */
final class Totp {
  private Totp() {}
  final static class Code { String code; int remaining; }

  static Code now(String input) {
    try {
      String s = input.trim(), alg = "SHA1";
      int digits = 6, period = 30;
      String secret = s;
      if (s.toLowerCase(Locale.ROOT).startsWith("otpauth://")) {
        Uri u = Uri.parse(s);
        secret = u.getQueryParameter("secret");
        if (u.getQueryParameter("algorithm") != null) alg = u.getQueryParameter("algorithm").toUpperCase(Locale.ROOT);
        if (u.getQueryParameter("digits") != null) digits = Integer.parseInt(u.getQueryParameter("digits"));
        if (u.getQueryParameter("period") != null) period = Integer.parseInt(u.getQueryParameter("period"));
      }
      if (secret == null || digits < 6 || digits > 8 || period < 10 || period > 120) return null;
      byte[] key = base32(secret);
      long t = System.currentTimeMillis() / 1000, counter = t / period;
      byte[] msg = new byte[8];
      for (int i = 7; i >= 0; i--) { msg[i] = (byte) counter; counter >>>= 8; }
      Mac mac = Mac.getInstance("Hmac" + alg);
      mac.init(new SecretKeySpec(key, "Hmac" + alg));
      byte[] h = mac.doFinal(msg);
      int o = h[h.length - 1] & 0xf;
      int bin = ((h[o] & 0x7f) << 24) | ((h[o + 1] & 0xff) << 16) | ((h[o + 2] & 0xff) << 8) | (h[o + 3] & 0xff);
      Code c = new Code();
      c.code = String.format(Locale.ROOT, "%0" + digits + "d", bin % (int) Math.pow(10, digits));
      c.remaining = (int) (period - t % period);
      return c;
    } catch (Exception e) {
      return null;
    }
  }

  private static byte[] base32(String s) {
    String clean = s.toUpperCase(Locale.ROOT).replaceAll("[\s-]", "").replaceAll("=+$", "");
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    int buf = 0, bits = 0;
    for (char ch : clean.toCharArray()) {
      int v = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(ch);
      if (v < 0) throw new IllegalArgumentException("bad key");
      buf = (buf << 5) | v; bits += 5;
      if (bits >= 8) { out.write((buf >> (bits - 8)) & 0xff); bits -= 8; }
    }
    return out.toByteArray();
  }
}
