package com.winessentials.app;

import java.security.GeneralSecurityException;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** scrypt (RFC 7914), as Node's crypto.scrypt computes it on the desktop. Android has no built-in scrypt. */
final class Scrypt {
  private Scrypt() {}

  static byte[] derive(byte[] pw, byte[] salt, int N, int r, int p, int len) throws GeneralSecurityException {
    byte[] B = pbkdf2(pw, salt, p * 128 * r);
    int[] V = new int[32 * r * N]; // the 128 MB working buffer for the vault's settings (N = 2^17, r = 8)
    for (int i = 0; i < p; i++) smix(B, i * 128 * r, r, N, V);
    return pbkdf2(pw, B, len);
  }

  /** PBKDF2-HMAC-SHA256 with one iteration, which is all scrypt uses. */
  private static byte[] pbkdf2(byte[] pw, byte[] salt, int len) throws GeneralSecurityException {
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(pw, "HmacSHA256"));
    byte[] out = new byte[len];
    for (int block = 1, off = 0; off < len; block++) {
      mac.update(salt);
      mac.update(new byte[] { (byte) (block >>> 24), (byte) (block >>> 16), (byte) (block >>> 8), (byte) block });
      byte[] u = mac.doFinal();
      int n = Math.min(u.length, len - off);
      System.arraycopy(u, 0, out, off, n);
      off += n;
    }
    return out;
  }

  private static void smix(byte[] B, int at, int r, int N, int[] V) {
    int n = 32 * r;
    int[] X = new int[n], Y = new int[n], T = new int[16], S = new int[16];
    for (int k = 0; k < n; k++) {
      int o = at + k * 4;
      X[k] = (B[o] & 0xff) | (B[o + 1] & 0xff) << 8 | (B[o + 2] & 0xff) << 16 | (B[o + 3] & 0xff) << 24;
    }
    for (int i = 0; i < N; i++) {
      System.arraycopy(X, 0, V, i * n, n);
      blockMix(X, Y, T, S, r);
    }
    for (int i = 0; i < N; i++) {
      int j = X[(2 * r - 1) * 16] & (N - 1); // N is a power of two
      int base = j * n;
      for (int k = 0; k < n; k++) X[k] ^= V[base + k];
      blockMix(X, Y, T, S, r);
    }
    for (int k = 0; k < n; k++) {
      int o = at + k * 4, v = X[k];
      B[o] = (byte) v; B[o + 1] = (byte) (v >>> 8); B[o + 2] = (byte) (v >>> 16); B[o + 3] = (byte) (v >>> 24);
    }
  }

  /** B = BlockMix(B); Y, T, S are scratch. */
  private static void blockMix(int[] B, int[] Y, int[] T, int[] S, int r) {
    System.arraycopy(B, (2 * r - 1) * 16, T, 0, 16);
    for (int i = 0; i < 2 * r; i++) {
      for (int k = 0; k < 16; k++) T[k] ^= B[i * 16 + k];
      salsa8(T, S);
      System.arraycopy(T, 0, Y, i * 16, 16);
    }
    for (int i = 0; i < r; i++) {
      System.arraycopy(Y, (2 * i) * 16, B, i * 16, 16);
      System.arraycopy(Y, (2 * i + 1) * 16, B, (r + i) * 16, 16);
    }
  }

  private static int R(int a, int b) { return (a << b) | (a >>> (32 - b)); }

  private static void salsa8(int[] B, int[] x) {
    System.arraycopy(B, 0, x, 0, 16);
    for (int i = 0; i < 8; i += 2) {
      x[4] ^= R(x[0] + x[12], 7);  x[8] ^= R(x[4] + x[0], 9);   x[12] ^= R(x[8] + x[4], 13);  x[0] ^= R(x[12] + x[8], 18);
      x[9] ^= R(x[5] + x[1], 7);   x[13] ^= R(x[9] + x[5], 9);  x[1] ^= R(x[13] + x[9], 13);  x[5] ^= R(x[1] + x[13], 18);
      x[14] ^= R(x[10] + x[6], 7); x[2] ^= R(x[14] + x[10], 9); x[6] ^= R(x[2] + x[14], 13);  x[10] ^= R(x[6] + x[2], 18);
      x[3] ^= R(x[15] + x[11], 7); x[7] ^= R(x[3] + x[15], 9);  x[11] ^= R(x[7] + x[3], 13);  x[15] ^= R(x[11] + x[7], 18);
      x[1] ^= R(x[0] + x[3], 7);   x[2] ^= R(x[1] + x[0], 9);   x[3] ^= R(x[2] + x[1], 13);   x[0] ^= R(x[3] + x[2], 18);
      x[6] ^= R(x[5] + x[4], 7);   x[7] ^= R(x[6] + x[5], 9);   x[4] ^= R(x[7] + x[6], 13);   x[5] ^= R(x[4] + x[7], 18);
      x[11] ^= R(x[10] + x[9], 7); x[8] ^= R(x[11] + x[10], 9); x[9] ^= R(x[8] + x[11], 13);  x[10] ^= R(x[9] + x[8], 18);
      x[12] ^= R(x[15] + x[14], 7); x[13] ^= R(x[12] + x[15], 9); x[14] ^= R(x[13] + x[12], 13); x[15] ^= R(x[14] + x[13], 18);
    }
    for (int i = 0; i < 16; i++) B[i] += x[i];
  }
}
