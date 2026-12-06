package com.winessentials.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The desktop vault file (vault.js format v1/v2): master password -> scrypt -> AES-256-GCM.
 * The file is a copy of the PC's encrypted vault; edits here are saved to it (same key, fresh IV), marked "dirty",
 * and sent to the PC, which merges them per item (newer edit wins) and returns its copy. The key only lives in memory.
 */
final class Vault {
  private Vault() {}

  static final long LOCK_AFTER = 5 * 60_000; // locks 5 minutes after you last used the app or autofill
  static final String[] TYPES = { "login", "note", "card", "identity" };
  static final String[] PLURAL = { "Logins", "Secure notes", "Cards", "Identities" };

  private static byte[] key;
  private static String salt;
  private static JSONObject data, kdf; // the decrypted vault and its file's KDF header, while unlocked
  private static int gen;              // bumped by every local edit, so a sync reply can't overwrite a newer edit
  private static long last;
  static List<Item> items = Collections.emptyList();
  static JSONObject icons = new JSONObject();

  static File file(Context c) { return new File(c.getFilesDir(), "vault.cpvault"); }
  static boolean exists(Context c) { return file(c).exists(); }
  static SharedPreferences prefs(Context c) { return c.getSharedPreferences("app", Context.MODE_PRIVATE); }

  static synchronized boolean unlocked() {
    if (key != null && SystemClock.elapsedRealtime() - last > LOCK_AFTER) lock();
    return key != null;
  }
  static synchronized void touch() { if (key != null) last = SystemClock.elapsedRealtime(); }
  static synchronized void lock() {
    if (key != null) Arrays.fill(key, (byte) 0);
    key = null; salt = null; data = null; kdf = null; items = Collections.emptyList(); icons = new JSONObject();
  }

  static JSONObject read(Context c) throws Exception {
    File f = file(c);
    byte[] b = new byte[(int) f.length()];
    try (FileInputStream in = new FileInputStream(f)) { int n = 0; while (n < b.length) { int k = in.read(b, n, b.length - n); if (k < 0) break; n += k; } }
    return new JSONObject(new String(b, StandardCharsets.UTF_8));
  }

  /** Writes a new copy of the encrypted file (from Drive), atomically. */
  static void write(Context c, String text) throws Exception {
    File tmp = new File(c.getFilesDir(), "vault.tmp");
    try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(text.getBytes(StandardCharsets.UTF_8)); o.getFD().sync(); }
    if (!tmp.renameTo(file(c))) throw new Exception("Couldn't save the vault.");
  }

  /** Slow (scrypt: a few seconds on an old phone). Run off the main thread. */
  static byte[] derive(JSONObject f, String password) throws Exception {
    JSONObject k = kdf(f);
    int N = k.getInt("N"), r = k.getInt("r"), p = k.getInt("p");
    byte[] pw = Normalizer.normalize(password, Normalizer.Form.NFKC).getBytes(StandardCharsets.UTF_8);
    try {
      return Scrypt.derive(pw, Base64.decode(k.getString("salt"), Base64.DEFAULT), N, r, p, 32);
    } catch (OutOfMemoryError e) {
      throw new Exception("Not enough memory to unlock. Close other apps and try again.");
    } finally {
      Arrays.fill(pw, (byte) 0);
    }
  }

  private static JSONObject kdf(JSONObject f) throws Exception {
    int v = f.optInt("v");
    if (v != 1 && v != 2) throw new Exception("This vault was made by a newer version of WinEssentials. Update the app.");
    JSONObject k = f.getJSONObject("kdf");
    int N = k.getInt("N"), r = k.getInt("r"), p = k.getInt("p");
    // same limits as the desktop: refuse weakened or absurd settings
    if (N < (1 << 14) || N > (1 << 20) || Integer.bitCount(N) != 1 || r < 8 || r > 32 || p < 1 || p > 4)
      throw new Exception("The vault file is damaged or has been tampered with.");
    return k;
  }

  /** Opens the local file with a key (from the master password or screen-lock unlock). */
  static synchronized void open(Context c, byte[] k) throws Exception {
    JSONObject f = read(c);
    JSONObject d = decrypt(f, k);
    if (d.optJSONArray("items") == null) d.put("items", new JSONArray());
    if (key != null && key != k) Arrays.fill(key, (byte) 0);
    key = k; kdf = kdf(f); salt = kdf.getString("salt"); data = d;
    index();
    last = SystemClock.elapsedRealtime();
  }

  private static void index() throws Exception {
    List<Item> list = new ArrayList<>();
    JSONArray arr = data.optJSONArray("items");
    for (int i = 0; arr != null && i < arr.length(); i++) {
      Item it = new Item(arr.getJSONObject(i));
      if (!it.deleted) list.add(it);
    }
    Collections.sort(list, (a, b) -> a.typeIndex != b.typeIndex ? a.typeIndex - b.typeIndex : a.sortKey.compareTo(b.sortKey));
    items = list;
    icons = data.optJSONObject("icons") != null ? data.optJSONObject("icons") : new JSONObject();
  }

  // ---------- editing ----------
  static boolean canEdit(Context c) { return PcLink.paired(c); } // ponytail: Drive-only phones are read-only (no Drive upload here)

  /** Adds or replaces an item (by id; a new one gets an id). Keeps the old password in its history like the PC. Returns its id. */
  static synchronized String put(Context c, JSONObject it) throws Exception {
    if (key == null) throw new Exception("The vault is locked.");
    long now = System.currentTimeMillis();
    if (it.optString("id").isEmpty()) it.put("id", java.util.UUID.randomUUID().toString()).put("created", now);
    JSONArray arr = data.getJSONArray("items");
    int at = -1;
    for (int i = 0; i < arr.length(); i++) if (it.getString("id").equals(arr.getJSONObject(i).optString("id"))) at = i;
    if (at >= 0) {
      String old = arr.getJSONObject(at).optString("password");
      if (!old.isEmpty() && !old.equals(it.optString("password"))) {
        JSONArray h = new JSONArray().put(new JSONObject().put("password", old).put("changedAt", now));
        JSONArray was = arr.getJSONObject(at).optJSONArray("history");
        for (int i = 0; was != null && i < was.length() && h.length() < 20; i++) h.put(was.get(i));
        it.put("history", h);
      }
      arr.put(at, it);
    } else arr.put(it);
    it.put("updated", now);
    commit(c);
    return it.getString("id");
  }

  /** Moves an item to the trash (the PC's trash too, after the next sync). */
  static synchronized void trash(Context c, String id) throws Exception {
    JSONArray arr = data.getJSONArray("items");
    for (int i = 0; i < arr.length(); i++) {
      JSONObject it = arr.getJSONObject(i);
      if (id.equals(it.optString("id"))) { long now = System.currentTimeMillis(); it.put("deletedAt", now).put("updated", now); }
    }
    commit(c);
  }

  private static void commit(Context c) throws Exception {
    write(c, encrypt());
    gen++;
    prefs(c).edit().putBoolean("dirty", true).commit();
    index();
    touch();
  }

  /** Same format the PC writes (vault.js save): v2 header as GCM additional data, fresh 12-byte IV. */
  private static String encrypt() throws Exception {
    String saltB64 = Base64.encodeToString(Base64.decode(kdf.getString("salt"), Base64.DEFAULT), Base64.NO_WRAP);
    String header = String.format(Locale.ROOT, "{\"v\":2,\"kdf\":{\"alg\":\"scrypt\",\"N\":%d,\"r\":%d,\"p\":%d,\"salt\":\"%s\"}}",
        kdf.getInt("N"), kdf.getInt("r"), kdf.getInt("p"), saltB64);
    byte[] iv = new byte[12];
    new java.security.SecureRandom().nextBytes(iv);
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
    c.updateAAD(header.getBytes(StandardCharsets.UTF_8));
    byte[] out = c.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
    return new JSONObject(header)
        .put("iv", Base64.encodeToString(iv, Base64.NO_WRAP))
        .put("tag", Base64.encodeToString(Arrays.copyOfRange(out, out.length - 16, out.length), Base64.NO_WRAP))
        .put("data", Base64.encodeToString(Arrays.copyOfRange(out, 0, out.length - 16), Base64.NO_WRAP)).toString();
  }

  /**
   * One sync, blocking (run on Ui.BG). PC: sends local edits when there are any (the reply is the merged vault),
   * otherwise downloads changes. Drive: downloads. Returns a message for the user, or null.
   */
  static String sync(Context c) throws Exception {
    boolean pc = PcLink.paired(c);
    int g;
    synchronized (Vault.class) { g = gen; }
    boolean dirty = pc && prefs(c).getBoolean("dirty", false);
    String text = !pc ? Drive.download(c) : dirty ? PcLink.upload(c) : PcLink.download(c);
    if (text == null) return pc ? null : "There's no vault on Google Drive yet. Turn on Google Drive sync in WinEssentials on your PC first.";
    synchronized (Vault.class) {
      if (gen != g) return null; // edited while we talked to the PC: keep the edit, it goes with the next sync
      write(c, text);
      if (pc) PcLink.saved(c);
      prefs(c).edit().putBoolean("dirty", false).commit();
      if (key != null && !reload(c)) return "Your master password was changed on another device. Unlock with the new one.";
    }
    return null;
  }

  /**
   * App logins (autofill remembers them as app:<package> → item id) get the app's own icon, stored in the vault's icons
   * like the PC's site icons, so both apps show it. A login with no website gets the app's address (androidapp://package)
   * to hang the icon on. Blocking (run on Ui.BG). True when something changed; then push() it.
   */
  static boolean addAppIcons(Context c) {
    try {
      synchronized (Vault.class) {
        if (key == null || !canEdit(c)) return false;
        boolean changed = false;
        android.content.pm.PackageManager pm = c.getPackageManager();
        JSONArray arr = data.getJSONArray("items");
        JSONObject ic = data.optJSONObject("icons");
        if (ic == null) data.put("icons", ic = new JSONObject());
        for (java.util.Map.Entry<String, ?> e : prefs(c).getAll().entrySet()) {
          if (!e.getKey().startsWith("app:")) continue;
          String pkg = e.getKey().substring(4);
          for (int i = 0; i < arr.length(); i++) {
            JSONObject it = arr.getJSONObject(i);
            if (!String.valueOf(e.getValue()).equals(it.optString("id")) || it.optLong("deletedAt") > 0) continue;
            if (it.optString("url").trim().isEmpty()) { it.put("url", "androidapp://" + pkg).put("updated", System.currentTimeMillis()); changed = true; }
            String host = hostOf(it.optString("url"));
            JSONObject have = ic.optJSONObject(host);
            if (host.isEmpty() || have != null && !have.optString("src").isEmpty()) continue;
            android.graphics.drawable.Drawable d;
            try { d = pm.getApplicationIcon(pkg); } catch (Exception notInstalled) { continue; }
            android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(96, 96, android.graphics.Bitmap.Config.ARGB_8888);
            d.setBounds(0, 0, 96, 96);
            d.draw(new android.graphics.Canvas(b));
            java.io.ByteArrayOutputStream png = new java.io.ByteArrayOutputStream();
            b.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, png);
            ic.put(host, new JSONObject().put("src", "data:image/png;base64," + Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP))
                .put("at", System.currentTimeMillis()));
            changed = true;
          }
        }
        if (changed) commit(c);
        return changed;
      }
    } catch (Exception e) { return false; }
  }

  /** After a local edit: try to send it to the PC now; when that fails it stays on the phone and goes with the next sync. */
  static void push(Context c) {
    Ui.BG.execute(() -> { try { sync(c); } catch (Exception ignored) {} });
  }

  /** Re-reads the local file with the key in memory (after a Drive download). False if it needs the password again. */
  static synchronized boolean reload(Context c) {
    if (key == null) return false;
    try { open(c, key); return true; } catch (Exception e) { lock(); return false; }
  }

  static synchronized byte[] keyCopy() { return key == null ? null : key.clone(); }
  static synchronized String salt() { return salt; }
  static String fileSalt(Context c) { try { return kdf(read(c)).getString("salt"); } catch (Exception e) { return null; } }

  private static JSONObject decrypt(JSONObject f, byte[] k) throws Exception {
    JSONObject kd = kdf(f);
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(k, "AES"), new GCMParameterSpec(128, Base64.decode(f.getString("iv"), Base64.DEFAULT)));
    if (f.getInt("v") >= 2) { // the header is authenticated: JSON.stringify({ v, kdf: { alg, N, r, p, salt } }) on the desktop
      String saltB64 = Base64.encodeToString(Base64.decode(kd.getString("salt"), Base64.DEFAULT), Base64.NO_WRAP);
      c.updateAAD(String.format(Locale.ROOT, "{\"v\":%d,\"kdf\":{\"alg\":\"scrypt\",\"N\":%d,\"r\":%d,\"p\":%d,\"salt\":\"%s\"}}",
          f.getInt("v"), kd.getInt("N"), kd.getInt("r"), kd.getInt("p"), saltB64).getBytes(StandardCharsets.UTF_8));
    }
    byte[] data = Base64.decode(f.getString("data"), Base64.DEFAULT), tag = Base64.decode(f.getString("tag"), Base64.DEFAULT);
    byte[] both = new byte[data.length + tag.length];
    System.arraycopy(data, 0, both, 0, data.length);
    System.arraycopy(tag, 0, both, data.length, tag.length);
    try {
      return new JSONObject(new String(c.doFinal(both), StandardCharsets.UTF_8));
    } catch (AEADBadTagException e) {
      throw new Exception("Wrong master password.");
    }
  }

  static String hostOf(String url) {
    if (url == null || url.trim().isEmpty()) return "";
    String u = url.trim();
    if (!u.matches("(?i)^[a-z][a-z0-9+.-]*:.*")) u = "https://" + u;
    String h = Uri.parse(u).getHost();
    return h == null ? "" : h.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
  }

  /** One vault entry. Values are read from the item's JSON when shown. */
  static final class Item {
    final JSONObject json;
    final String id, type, title, sub, host, search, sortKey;
    final int typeIndex;
    final boolean favorite, deleted;

    Item(JSONObject j) {
      json = j;
      id = j.optString("id");
      String t = j.optString("type");
      typeIndex = Math.max(0, Arrays.asList(TYPES).indexOf(t));
      type = TYPES[typeIndex];
      host = "login".equals(type) ? hostOf(j.optString("url")) : "";
      String ttl = j.optString("title");
      title = !ttl.isEmpty() ? ttl : !j.optString("url").isEmpty() ? j.optString("url") : new String[] { "Login", "Secure note", "Card", "Identity" }[typeIndex];
      favorite = j.optBoolean("favorite");
      deleted = j.optLong("deletedAt") > 0;
      switch (type) {
        case "login": sub = first(j.optString("username"), j.optString("url")); break;
        case "card": {
          String d = j.optString("number").replaceAll("\\D", "");
          sub = d.isEmpty() ? j.optString("cardholder") : "•••• " + d.substring(Math.max(0, d.length() - 4));
          break;
        }
        case "identity": sub = first(j.optString("fullName"), j.optString("email")); break;
        default: sub = "Secure note";
      }
      // non-secret text only, like the desktop's search
      StringBuilder s = new StringBuilder(title).append(' ').append(sub).append(' ');
      for (String k : new String[] { "username", "url", "cardholder", "fullName", "email", "phone", "company" }) s.append(j.optString(k)).append(' ');
      JSONArray tags = j.optJSONArray("tags");
      for (int i = 0; tags != null && i < tags.length(); i++) s.append(tags.optString(i)).append(' ');
      search = s.toString().toLowerCase(Locale.ROOT);
      sortKey = title.toLowerCase(Locale.ROOT);
    }

    String get(String k) { return json.optString(k); }
    private static String first(String a, String b) { return a.isEmpty() ? b : a; }
  }
}
