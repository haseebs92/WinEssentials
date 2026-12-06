package com.winessentials.app;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.text.method.PasswordTransformationMethod;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;

/** One item, laid out like the PC's detail pane: big tile + title, then cards of fields with copy / show / open. */
public final class ItemActivity extends Activity {
  // key, label, kind (t = text, s = secret, u = website, o = one-time code, m = multiline), per type like vault-schema.js
  static final String[][][] FIELDS = {
      { { "username", "Username", "t" }, { "password", "Password", "s" }, { "url", "Website", "u" }, { "totp", "One-time code", "o" } },
      {},
      { { "cardholder", "Cardholder name", "t" }, { "number", "Card number", "s" }, { "expiry", "Expiry", "t" }, { "cvv", "Security code", "s" }, { "pin", "PIN", "s" } },
      { { "fullName", "Full name", "t" }, { "email", "Email", "t" }, { "phone", "Phone", "t" }, { "company", "Company", "t" }, { "address", "Address", "m" } },
  };
  private static final String[] TYPE = { "Login", "Secure note", "Card", "Identity" };
  private Vault.Item it;
  private TextView totpView;
  private Ring ring;
  private final Runnable tick = new Runnable() {
    @Override public void run() {
      Totp.Code c = Totp.now(it.get("totp"));
      if (c == null) totpView.setText("Invalid key");
      else {
        totpView.setText(c.code.substring(0, c.code.length() / 2) + " " + c.code.substring(c.code.length() / 2));
        ring.set(c.remaining, 30);
      }
      Ui.MAIN.postDelayed(this, 1000);
    }
  };

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (BuildConfig.SECURE) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    String id = getIntent().getStringExtra("id");
    for (Vault.Item x : Vault.items) if (x.id.equals(id)) it = x;
    if (it == null) { finish(); return; }

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    String itemId = id;
    root.addView(Vault.canEdit(this)
        ? Ui.bar(this, "", true, Ui.iconButton(this, R.drawable.ic_edit, "Edit", v -> startActivity(new Intent(this, EditActivity.class).putExtra("id", itemId))))
        : Ui.bar(this, "", true));
    ScrollView sv = new ScrollView(this);
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    int pad = Ui.dp(this, 16);
    l.setPadding(pad, 0, pad, Ui.dp(this, 28));
    sv.addView(l);
    root.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

    // header: 56dp tile (.tile.lg), title, type
    LinearLayout head = new LinearLayout(this);
    head.setGravity(Gravity.CENTER_VERTICAL);
    head.setPadding(Ui.dp(this, 4), Ui.dp(this, 4), 0, Ui.dp(this, 18));
    FrameLayout tile = new FrameLayout(this);
    TextView letter = Ui.text(this, "", 22, android.R.color.white, true);
    letter.setTextColor(0xffffffff);
    letter.setGravity(Gravity.CENTER);
    ImageView icon = new ImageView(this);
    icon.setLayoutParams(new FrameLayout.LayoutParams(Ui.dp(this, 56), Ui.dp(this, 56)));
    tile.addView(letter, new FrameLayout.LayoutParams(Ui.dp(this, 56), Ui.dp(this, 56)));
    tile.addView(icon);
    Ui.tile(icon, letter, it, 15);
    head.addView(tile);
    LinearLayout names = new LinearLayout(this);
    names.setOrientation(LinearLayout.VERTICAL);
    TextView title = Ui.text(this, it.title, 21, R.color.text, true);
    names.addView(title);
    names.addView(Ui.text(this, TYPE[it.typeIndex] + (it.favorite ? "  ★" : ""), 13.5f, R.color.muted, false));
    LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
    np.leftMargin = Ui.dp(this, 14);
    head.addView(names, np);
    l.addView(head);

    LinearLayout main = Ui.card(this);
    for (String[] f : FIELDS[it.typeIndex]) {
      String v = it.get(f[0]);
      if (!v.isEmpty()) field(main, f[1], v, f[2]);
    }
    addCard(l, null, main);

    JSONArray custom = it.json.optJSONArray("custom");
    LinearLayout more = Ui.card(this);
    for (int i = 0; custom != null && i < custom.length(); i++) {
      JSONObject c = custom.optJSONObject(i);
      if (c != null && !c.optString("value").isEmpty()) field(more, c.optString("label", "Field"), c.optString("value"), c.optBoolean("secret") ? "s" : "t");
    }
    addCard(l, "Custom fields", more);

    if (!it.get("notes").isEmpty()) {
      LinearLayout notes = Ui.card(this);
      field(notes, null, it.get("notes"), "m");
      addCard(l, "Notes", notes);
    }
    setContentView(root);
    Ui.fitInsets(root);
  }

  private void addCard(LinearLayout parent, String heading, LinearLayout card) {
    if (card.getChildCount() == 0) return;
    if (heading != null) {
      TextView h = Ui.label(this, heading);
      h.setPadding(Ui.dp(this, 6), Ui.dp(this, 18), 0, Ui.dp(this, 8));
      parent.addView(h);
    }
    parent.addView(card, Ui.wide(heading == null ? 0 : 0));
  }

  /** One .f row: label, value, actions on the right; tap the row to copy. */
  private void field(LinearLayout card, String label, String value, String kind) {
    if (card.getChildCount() > 0) { // divider (.f border-top)
      View line = new View(this);
      line.setBackgroundColor(Ui.color(this, R.color.line2));
      LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Ui.dp(this, 1));
      lp.leftMargin = Ui.dp(this, 16);
      card.addView(line, lp);
    }
    LinearLayout row = new LinearLayout(this);
    row.setGravity(Gravity.CENTER_VERTICAL);
    row.setMinimumHeight(Ui.dp(this, 64));
    row.setPadding(Ui.dp(this, 16), Ui.dp(this, 10), Ui.dp(this, 6), Ui.dp(this, 10));
    row.setBackground(Ui.pressable(this, null, 0));

    LinearLayout text = new LinearLayout(this);
    text.setOrientation(LinearLayout.VERTICAL);
    if (label != null) text.addView(Ui.text(this, label, 12, R.color.muted, false));
    TextView val = Ui.text(this, value, 15.5f, R.color.text, false);
    if ("s".equals(kind)) { val.setTransformationMethod(PasswordTransformationMethod.getInstance()); val.setLetterSpacing(0.12f); }
    if ("u".equals(kind)) val.setTextColor(Ui.color(this, R.color.accent));
    if ("m".equals(kind)) { val.setTextIsSelectable(true); val.setLineSpacing(0, 1.15f); }
    text.addView(val, Ui.wide(Ui.dp(this, 2)));
    row.addView(text, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));

    if ("o".equals(kind)) { // .val.totp: big accent code with a countdown ring
      totpView = val;
      val.setTextColor(Ui.color(this, R.color.accent));
      val.setTextSize(23);
      val.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
      val.setLetterSpacing(0.06f);
      ring = new Ring(this);
      LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(Ui.dp(this, 22), Ui.dp(this, 22));
      rp.rightMargin = Ui.dp(this, 6);
      row.addView(ring, rp);
    }
    if ("s".equals(kind)) {
      ImageView[] eye = new ImageView[1];
      eye[0] = Ui.iconButton(this, R.drawable.ic_eye, "Show", v -> {
        boolean hidden = val.getTransformationMethod() != null;
        val.setTransformationMethod(hidden ? null : PasswordTransformationMethod.getInstance());
        val.setLetterSpacing(hidden ? 0.02f : 0.12f);
        eye[0].setImageResource(hidden ? R.drawable.ic_eyeoff : R.drawable.ic_eye);
      });
      row.addView(eye[0]);
    }
    if ("u".equals(kind)) row.addView(Ui.iconButton(this, R.drawable.ic_ext, "Open website", v -> {
      try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(value.matches("(?i)^[a-z][a-z0-9+.-]*:.*") ? value : "https://" + value))); } catch (Exception ignored) {}
    }));
    boolean secret = "s".equals(kind) || "o".equals(kind);
    String name = label == null ? "Notes" : label;
    View.OnClickListener copy = v -> {
      Vault.touch();
      String out = value;
      if ("o".equals(kind)) { Totp.Code c = Totp.now(value); if (c == null) return; out = c.code; }
      Ui.copy(this, name, out, secret);
    };
    row.addView(Ui.iconButton(this, R.drawable.ic_copy, "Copy " + name, copy));
    if (!"m".equals(kind)) row.setOnClickListener(copy);
    card.addView(row);
  }

  @Override protected void onResume() {
    super.onResume();
    if (!Vault.unlocked()) { finish(); return; }
    if (!Vault.items.contains(it)) { // edited, trashed or synced since: show the current copy
      for (Vault.Item x : Vault.items) if (x.id.equals(it.id)) { recreate(); return; }
      finish();
      return;
    }
    if (totpView != null) Ui.MAIN.post(tick);
  }

  @Override protected void onPause() { super.onPause(); Ui.MAIN.removeCallbacks(tick); }
  @Override public void onUserInteraction() { Vault.touch(); }

  /** One-time code countdown (.ring): accent arc, red for the last 5 seconds. */
  private static final class Ring extends View {
    private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG), arc = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF box = new RectF();
    private float frac = 1;
    private boolean low;

    Ring(Context c) {
      super(c);
      for (Paint p : new Paint[] { track, arc }) { p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(Ui.dp(c, 2.5f)); p.setStrokeCap(Paint.Cap.ROUND); }
      track.setColor(Ui.color(c, R.color.line));
    }
    void set(int remaining, int period) { frac = remaining / (float) period; low = remaining <= 5; invalidate(); }

    @Override protected void onDraw(Canvas c) {
      float s = arc.getStrokeWidth() / 2;
      box.set(s, s, getWidth() - s, getHeight() - s);
      c.drawOval(box, track);
      arc.setColor(Ui.color(getContext(), low ? R.color.danger : R.color.accent));
      c.drawArc(box, -90, 360 * frac, false, arc);
    }
  }
}
