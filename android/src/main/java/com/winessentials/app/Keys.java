package com.winessentials.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Hardware-backed keys from the Android Keystore; they never leave it. "store" seals the Google token. "quick" seals
 * the vault key for screen-lock unlock and only works for a minute after the phone's PIN, pattern or fingerprint.
 */
final class Keys {
  private Keys() {}
  static final String STORE = "store", QUICK = "quick";

  private static SecretKey key(String alias) throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    if (ks.containsAlias(alias)) return (SecretKey) ks.getKey(alias, null);
    KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256);
    if (QUICK.equals(alias)) b.setUserAuthenticationRequired(true).setUserAuthenticationValidityDurationSeconds(60);
    KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    g.init(b.build());
    return g.generateKey();
  }

  /** Throws UserNotAuthenticatedException for QUICK when the phone wasn't unlocked in the last minute. */
  static String seal(String alias, byte[] plain) throws Exception {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, key(alias));
    return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(c.doFinal(plain), Base64.NO_WRAP);
  }

  static byte[] open(String alias, String sealed) throws Exception {
    String[] p = sealed.split(":");
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, key(alias), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
    return c.doFinal(Base64.decode(p[1], Base64.NO_WRAP));
  }

  static void drop(String alias) {
    try { KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null); ks.deleteEntry(alias); } catch (Exception ignored) {}
  }
}
