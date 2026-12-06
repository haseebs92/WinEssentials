package com.winessentials.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;
import android.text.InputType;
import android.util.Base64;
import android.util.LruCache;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Shared helpers: background threads, clipboard, and the look (vault.css on the PC, in code: same colors,
 * radii, icons and type sizes, so both apps feel like one product).
 */
final class Ui {
  private Ui() {}
  static final Handler MAIN = new Handler(Looper.getMainLooper());
  static final ExecutorService BG = Executors.newSingleThreadExecutor();      // vault + network, one at a time
  private static final ExecutorService ICONS = Executors.newSingleThreadExecutor(); // never waits behind an unlock
  private static final LruCache<String, Bitmap> CACHE = new LruCache<>(150);
  // same as TYPE_COLOR / type icons in ui-common.js
  private static final int[] TYPE_COLOR = { 0, 0xffd4880f, 0xff7b5cf0, 0xff13a3a3 };
  static final int[] TYPE_ICON = { R.drawable.ic_key, R.drawable.ic_note, R.drawable.ic_card, R.drawable.ic_id };
  private static int copies;

  // ---------- measurements & colors ----------
  static int dp(Context c, float v) { return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.getResources().getDisplayMetrics())); }
  static int color(Context c, int id) { return c.getColor(id); }

  static GradientDrawable shape(Context c, int fill, float radius, int stroke) {
    GradientDrawable g = new GradientDrawable();
    g.setColor(fill);
    g.setCornerRadius(dp(c, radius));
    if (stroke != 0) g.setStroke(dp(c, 1), stroke);
    return g;
  }
  static Drawable pressable(Context c, Drawable content, float radius) {
    return new RippleDrawable(ColorStateList.valueOf(color(c, R.color.hover)), content, shape(c, Color.WHITE, radius, 0));
  }

  // ---------- widgets ----------
  static TextView text(Context c, String s, float sp, int colorRes, boolean medium) {
    TextView t = new TextView(c);
    t.setText(s);
    t.setTextSize(sp);
    t.setTextColor(color(c, colorRes));
    if (medium) t.setTypeface(android.graphics.Typeface.create("sans-serif-medium", android.graphics.Typeface.NORMAL));
    return t;
  }

  /** .btn.primary / .btn.ghost / .linkbtn */
  static TextView button(Context c, String label, String kind) {
    TextView b = text(c, label, 15, "primary".equals(kind) ? android.R.color.white : "link".equals(kind) ? R.color.accent : R.color.text, true);
    if ("primary".equals(kind)) b.setTextColor(Color.WHITE);
    b.setGravity(Gravity.CENTER);
    b.setMinHeight(dp(c, "link".equals(kind) ? 40 : 48));
    b.setPadding(dp(c, 16), 0, dp(c, 16), 0);
    int fill = "primary".equals(kind) ? color(c, R.color.accent) : Color.TRANSPARENT;
    int stroke = "ghost".equals(kind) ? color(c, R.color.line) : 0;
    b.setBackground(pressable(c, shape(c, fill, 10, stroke), 10));
    b.setClickable(true);
    b.setFocusable(true);
    return b;
  }

  /** .field: rounded, filled, 1dp border that turns accent on focus. */
  static EditText field(Context c, String hint, boolean password) {
    EditText e = new EditText(c);
    e.setHint(hint);
    e.setSingleLine(true);
    e.setTextSize(15.5f);
    e.setTextColor(color(c, R.color.text));
    e.setHintTextColor(color(c, R.color.muted));
    e.setInputType(password ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_CLASS_TEXT);
    e.setPadding(dp(c, 14), 0, dp(c, 14), 0);
    e.setMinHeight(dp(c, 50));
    GradientDrawable g = shape(c, color(c, R.color.field), 10, color(c, R.color.line));
    e.setBackground(g);
    e.setOnFocusChangeListener((v, has) -> g.setStroke(dp(c, has ? 2 : 1), color(c, has ? R.color.accent : R.color.line)));
    if (Build.VERSION.SDK_INT >= 26) e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
    return e;
  }

  static ImageView icon(Context c, int res, int colorRes, int sizeDp) {
    ImageView i = new ImageView(c);
    i.setImageResource(res);
    i.setColorFilter(color(c, colorRes));
    i.setLayoutParams(new LinearLayout.LayoutParams(dp(c, sizeDp), dp(c, sizeDp)));
    return i;
  }

  /** .ibtn: 44dp touch target, round highlight. */
  static ImageView iconButton(Context c, int res, String label, View.OnClickListener click) {
    ImageView i = icon(c, res, R.color.text2, 44);
    int p = dp(c, 11);
    i.setPadding(p, p, p, p);
    i.setBackground(new RippleDrawable(ColorStateList.valueOf(color(c, R.color.hover)), null, null));
    i.setContentDescription(label);
    i.setOnClickListener(click);
    return i;
  }

  /** .card: panel color, 1dp line border, 14dp corners. */
  static LinearLayout card(Context c) {
    LinearLayout l = new LinearLayout(c);
    l.setOrientation(LinearLayout.VERTICAL);
    l.setBackground(shape(c, color(c, R.color.panel), 14, color(c, R.color.line)));
    l.setClipToOutline(true);
    return l;
  }

  /** .set-h / .card-h section label. */
  static TextView label(Context c, String s) {
    TextView t = text(c, s.toUpperCase(), 11, R.color.muted, true);
    t.setLetterSpacing(0.06f);
    return t;
  }

  static LinearLayout.LayoutParams wide(int top) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    lp.topMargin = top;
    return lp;
  }

  /** Top bar: optional back arrow, logo + title, then icon buttons. Like the PC window's title bar. */
  static LinearLayout bar(Activity a, String title, boolean back, View... actions) {
    LinearLayout l = new LinearLayout(a);
    l.setGravity(Gravity.CENTER_VERTICAL);
    l.setPadding(dp(a, back ? 4 : 18), dp(a, 6), dp(a, 6), dp(a, 6));
    if (back) l.addView(iconButton(a, R.drawable.ic_back, "Back", v -> a.finish()));
    else {
      ImageView logo = new ImageView(a);
      logo.setImageResource(R.mipmap.ic_launcher);
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(a, 28), dp(a, 28));
      lp.rightMargin = dp(a, 10);
      l.addView(logo, lp);
    }
    TextView t = text(a, title, 18, R.color.text, true);
    t.setSingleLine(true);
    t.setEllipsize(android.text.TextUtils.TruncateAt.END);
    l.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
    for (View v : actions) l.addView(v);
    return l;
  }

  /** Search box (.search): icon + borderless input inside a rounded field. */
  static EditText search(Context c, LinearLayout parent, String hint) {
    LinearLayout box = new LinearLayout(c);
    box.setGravity(Gravity.CENTER_VERTICAL);
    box.setPadding(dp(c, 12), 0, dp(c, 8), 0);
    GradientDrawable g = shape(c, color(c, R.color.field), 10, color(c, R.color.line));
    box.setBackground(g);
    box.addView(icon(c, R.drawable.ic_search, R.color.muted, 18));
    EditText e = new EditText(c);
    e.setHint(hint);
    e.setSingleLine(true);
    e.setTextSize(15);
    e.setTextColor(color(c, R.color.text));
    e.setHintTextColor(color(c, R.color.muted));
    e.setBackground(null);
    e.setPadding(dp(c, 10), 0, 0, 0);
    e.setMinHeight(dp(c, 46));
    if (Build.VERSION.SDK_INT >= 26) e.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
    e.setOnFocusChangeListener((v, has) -> g.setStroke(dp(c, has ? 2 : 1), color(c, has ? R.color.accent : R.color.line)));
    box.addView(e, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
    LinearLayout.LayoutParams lp = wide(dp(c, 4));
    lp.leftMargin = lp.rightMargin = dp(c, 16);
    lp.bottomMargin = dp(c, 4);
    parent.addView(box, lp);
    return e;
  }

  /** Keeps content clear of the status bar, navigation bar and keyboard (Android 15+ always draws edge to edge). */
  static void fitInsets(View root) {
    root.setOnApplyWindowInsetsListener((v, in) -> {
      int top, bottom, left, right;
      if (Build.VERSION.SDK_INT >= 30) {
        android.graphics.Insets s = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
        top = s.top; bottom = s.bottom; left = s.left; right = s.right;
      } else {
        top = in.getSystemWindowInsetTop(); bottom = in.getSystemWindowInsetBottom(); left = in.getSystemWindowInsetLeft(); right = in.getSystemWindowInsetRight();
      }
      v.setPadding(left, top, right, bottom);
      return in;
    });
    root.requestApplyInsets();
  }

  // ---------- clipboard ----------
  /** Copies text; secrets are flagged sensitive (hidden from the keyboard's clipboard preview) and cleared after 30 s. */
  static void copy(Context c, String label, String text, boolean secret) {
    ClipboardManager cm = (ClipboardManager) c.getSystemService(Context.CLIPBOARD_SERVICE);
    ClipData clip = ClipData.newPlainText(label, text);
    if (secret && Build.VERSION.SDK_INT >= 24) {
      PersistableBundle b = new PersistableBundle();
      b.putBoolean("android.content.extra.IS_SENSITIVE", true);
      clip.getDescription().setExtras(b);
    }
    cm.setPrimaryClip(clip);
    int mine = ++copies;
    if (secret) MAIN.postDelayed(() -> {
      if (mine != copies) return; // something newer was copied from here
      // ponytail: from the background Android won't show us the clipboard, so this can't check it's still ours
      ClipData now = cm.getPrimaryClip();
      if (now != null && now.getItemCount() > 0 && !text.contentEquals(String.valueOf(now.getItemAt(0).getText()))) return;
      if (Build.VERSION.SDK_INT >= 28) cm.clearPrimaryClip(); else cm.setPrimaryClip(ClipData.newPlainText("", ""));
    }, 30_000);
    if (Build.VERSION.SDK_INT < 33) Toast.makeText(c, label + " copied" + (secret ? " · clears in 30 s" : ""), Toast.LENGTH_SHORT).show();
  }

  // ---------- item tiles (.tile) ----------
  /** Letter tile for logins, type icon for the rest; the site's icon (saved in the vault by the PC) replaces the letter. */
  static void tile(ImageView img, TextView letter, Vault.Item it, float radius) {
    Context c = img.getContext();
    int bg = it.typeIndex > 0 ? TYPE_COLOR[it.typeIndex] : Color.HSVToColor(new float[] { hue(it.title), 0.58f, 0.70f });
    letter.setBackground(shape(c, bg, radius, 0));
    img.setTag(it.host);
    img.setBackground(null);
    if (it.typeIndex > 0) { // type icon on its color, like the PC
      letter.setText("");
      img.setImageResource(TYPE_ICON[it.typeIndex]);
      img.setColorFilter(Color.WHITE);
      int p = Math.round(img.getLayoutParams() != null && img.getLayoutParams().width > 0 ? img.getLayoutParams().width * 0.24f : dp(c, 10));
      img.setPadding(p, p, p, p);
      img.setVisibility(View.VISIBLE);
      return;
    }
    letter.setText(initial(it.title));
    img.clearColorFilter();
    img.setImageBitmap(null);
    img.setVisibility(View.GONE);
    if (it.host.isEmpty()) return;
    Bitmap hit = CACHE.get(it.host);
    if (hit != null) { showIcon(img, hit, radius); return; }
    JSONObject ic = Vault.icons.optJSONObject(it.host);
    String src = ic == null ? "" : ic.optString("src");
    if (!src.startsWith("data:image/")) return;
    String host = it.host;
    ICONS.execute(() -> {
      Bitmap b = null;
      try {
        byte[] bytes = Base64.decode(src.substring(src.indexOf(',') + 1), Base64.DEFAULT);
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
        int want = dp(c, 40), s = 1;
        while (o.outWidth / (s * 2) >= want) s *= 2;
        o = new BitmapFactory.Options();
        o.inSampleSize = s;
        b = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, o);
      } catch (Exception ignored) {}
      if (b == null) return;
      CACHE.put(host, b);
      Bitmap fb = b;
      MAIN.post(() -> { if (host.equals(img.getTag())) showIcon(img, fb, radius); });
    });
  }

  private static void showIcon(ImageView img, Bitmap b, float radius) { // .tile.site: white with a faint ring
    Context c = img.getContext();
    img.setBackground(shape(c, Color.WHITE, radius, 0x14000000));
    img.clearColorFilter();
    img.setImageBitmap(b);
    int p = Math.round(img.getLayoutParams() != null && img.getLayoutParams().width > 0 ? img.getLayoutParams().width * 0.16f : dp(c, 6));
    img.setPadding(p, p, p, p);
    img.setVisibility(View.VISIBLE);
  }

  private static String initial(String s) {
    for (char ch : s.toCharArray()) if (Character.isLetterOrDigit(ch)) return String.valueOf(Character.toUpperCase(ch));
    return "?";
  }

  private static float hue(String s) {
    long h = 7;
    for (char ch : s.toCharArray()) h = (h * 31 + ch) & 0xffffffffL;
    return h % 360;
  }
}
