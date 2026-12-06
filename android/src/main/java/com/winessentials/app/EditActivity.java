package com.winessentials.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/** Add or edit an item (any type), or move it to the trash. Saved on the phone, then sent to the PC. */
public final class EditActivity extends Activity {
  private JSONObject item;  // a copy: the vault only changes on Save
  private int type;
  private boolean favorite;
  private LinearLayout form;
  private EditText title, notes;
  private final Map<String, EditText> inputs = new LinkedHashMap<>();

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (BuildConfig.SECURE) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    String id = getIntent().getStringExtra("id");
    try {
      for (Vault.Item x : Vault.items) if (x.id.equals(id)) { item = new JSONObject(x.json.toString()); type = x.typeIndex; }
      if (item == null) item = new JSONObject().put("type", "login");
    } catch (Exception e) { finish(); return; }
    favorite = item.optBoolean("favorite");
    boolean isNew = id == null;

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    ImageView star = Ui.iconButton(this, R.drawable.ic_star, "Favorite", null);
    star.setColorFilter(favorite ? 0xfff5b301 : Ui.color(this, R.color.text2));
    star.setOnClickListener(v -> { favorite = !favorite; star.setColorFilter(favorite ? 0xfff5b301 : Ui.color(this, R.color.text2)); });
    TextView save = Ui.button(this, "Save", "link");
    save.setOnClickListener(v -> save(save));
    root.addView(Ui.bar(this, isNew ? "New item" : "Edit", true, star, save));

    ScrollView sv = new ScrollView(this);
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    int pad = Ui.dp(this, 16);
    l.setPadding(pad, Ui.dp(this, 4), pad, Ui.dp(this, 28));
    sv.addView(l);
    root.addView(sv, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));

    if (isNew) { // type chips (.seg)
      LinearLayout seg = new LinearLayout(this);
      String[] names = { "Login", "Note", "Card", "Identity" };
      TextView[] chips = new TextView[4];
      for (int i = 0; i < 4; i++) {
        int t = i;
        chips[i] = Ui.text(this, names[i], 13.5f, R.color.text2, true);
        chips[i].setGravity(Gravity.CENTER);
        chips[i].setMinHeight(Ui.dp(this, 38));
        chips[i].setOnClickListener(v -> { type = t; paintChips(chips); buildForm(); });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        if (i > 0) lp.leftMargin = Ui.dp(this, 6);
        seg.addView(chips[i], lp);
      }
      paintChips(chips);
      l.addView(seg, Ui.wide(Ui.dp(this, 4)));
    }

    title = Ui.field(this, "Name, like Instagram", false);
    title.setText(item.optString("title"));
    l.addView(label("Name"), Ui.wide(Ui.dp(this, 14)));
    l.addView(title, Ui.wide(Ui.dp(this, 6)));
    form = new LinearLayout(this);
    form.setOrientation(LinearLayout.VERTICAL);
    l.addView(form, Ui.wide(0));
    notes = Ui.field(this, "Notes", false);
    notes.setSingleLine(false);
    notes.setMinLines(3);
    notes.setGravity(Gravity.TOP);
    notes.setPadding(Ui.dp(this, 14), Ui.dp(this, 12), Ui.dp(this, 14), Ui.dp(this, 12));
    notes.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
    notes.setText(item.optString("notes"));
    l.addView(label("Notes"), Ui.wide(Ui.dp(this, 14)));
    l.addView(notes, Ui.wide(Ui.dp(this, 6)));
    buildForm();

    if (!isNew) {
      TextView del = Ui.button(this, "Move to trash", "ghost");
      del.setTextColor(Ui.color(this, R.color.danger));
      del.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("Move to trash?")
          .setMessage("It also goes to the trash on your PC, where you can restore it.")
          .setPositiveButton("Move to trash", (d, w) -> run(() -> Vault.trash(this, id), "Moved to trash"))
          .setNegativeButton("Cancel", null).show());
      l.addView(del, Ui.wide(Ui.dp(this, 26)));
    }
    setContentView(root);
    Ui.fitInsets(root);
  }

  private void paintChips(TextView[] chips) {
    for (int i = 0; i < chips.length; i++) {
      boolean on = i == type;
      chips[i].setTextColor(on ? 0xffffffff : Ui.color(this, R.color.text2));
      chips[i].setBackground(Ui.pressable(this, Ui.shape(this, on ? Ui.color(this, R.color.accent) : Ui.color(this, R.color.field), 9,
          on ? 0 : Ui.color(this, R.color.line)), 9));
    }
  }

  private TextView label(String s) {
    TextView t = Ui.text(this, s, 12.5f, R.color.muted, true);
    t.setPadding(Ui.dp(this, 2), 0, 0, 0);
    return t;
  }

  /** The type's fields (same table as the item screen, from vault-schema.js), keeping what was typed when the type changes. */
  private void buildForm() {
    for (Map.Entry<String, EditText> e : inputs.entrySet()) try { item.put(e.getKey(), e.getValue().getText().toString()); } catch (Exception ignored) {}
    inputs.clear();
    form.removeAllViews();
    for (String[] f : ItemActivity.FIELDS[type]) {
      String kind = f[2];
      EditText e = Ui.field(this, f[1], "s".equals(kind));
      e.setText(item.optString(f[0]));
      if ("u".equals(kind)) e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
      if ("username".equals(f[0]) || "email".equals(f[0])) e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
      if ("m".equals(kind)) { e.setSingleLine(false); e.setMinLines(2); e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE); }
      if ("s".equals(kind)) e.setTypeface(android.graphics.Typeface.MONOSPACE);
      inputs.put(f[0], e);
      form.addView(label(f[1]), Ui.wide(Ui.dp(this, 14)));
      LinearLayout row = new LinearLayout(this);
      row.setGravity(Gravity.CENTER_VERTICAL);
      row.addView(e, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
      if ("s".equals(kind)) {
        ImageView[] eye = new ImageView[1];
        eye[0] = Ui.iconButton(this, R.drawable.ic_eye, "Show", v -> {
          boolean hidden = (e.getInputType() & InputType.TYPE_MASK_VARIATION) == InputType.TYPE_TEXT_VARIATION_PASSWORD;
          e.setInputType(InputType.TYPE_CLASS_TEXT | (hidden ? InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD : InputType.TYPE_TEXT_VARIATION_PASSWORD));
          e.setTypeface(android.graphics.Typeface.MONOSPACE);
          e.setSelection(e.length());
          eye[0].setImageResource(hidden ? R.drawable.ic_eyeoff : R.drawable.ic_eye);
        });
        row.addView(eye[0]);
      }
      if ("password".equals(f[0])) row.addView(Ui.iconButton(this, R.drawable.ic_dice, "Generate a password", v -> {
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD);
        e.setTypeface(android.graphics.Typeface.MONOSPACE);
        e.setText(generate());
        e.setSelection(e.length());
      }));
      form.addView(row, Ui.wide(Ui.dp(this, 6)));
    }
  }

  private void save(View btn) {
    try {
      for (Map.Entry<String, EditText> e : inputs.entrySet()) item.put(e.getKey(), e.getValue().getText().toString());
      item.put("type", Vault.TYPES[type]).put("title", title.getText().toString().trim()).put("notes", notes.getText().toString())
          .put("favorite", favorite);
    } catch (Exception e) { return; }
    if (item.optString("title").isEmpty() && item.optString("url").isEmpty() && item.optString("username").isEmpty()) {
      Toast.makeText(this, "Give it a name first.", Toast.LENGTH_SHORT).show();
      return;
    }
    btn.setEnabled(false);
    run(() -> Vault.put(this, item), "Saved");
  }

  private interface Job { void run() throws Exception; }

  private void run(Job job, String done) {
    Ui.BG.execute(() -> {
      String err = null;
      try { job.run(); } catch (Exception e) { err = e.getMessage(); }
      String m = err;
      Ui.MAIN.post(() -> {
        if (m != null) { Toast.makeText(this, m, Toast.LENGTH_LONG).show(); return; }
        Toast.makeText(this, done, Toast.LENGTH_SHORT).show();
        finish();
      });
      if (err == null) Vault.push(getApplicationContext());
    });
  }

  /** 20 characters from all four sets, ambiguous ones left out, at least one of each (like vault.js generate). */
  static String generate() {
    String[] sets = { "abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789", "!@#$%^&*-_=+?.:;~" };
    SecureRandom r = new SecureRandom();
    StringBuilder all = new StringBuilder();
    char[] out = new char[20];
    for (int i = 0; i < sets.length; i++) { all.append(sets[i]); out[i] = sets[i].charAt(r.nextInt(sets[i].length())); }
    for (int i = sets.length; i < out.length; i++) out[i] = all.charAt(r.nextInt(all.length()));
    for (int i = out.length - 1; i > 0; i--) { int j = r.nextInt(i + 1); char t = out[i]; out[i] = out[j]; out[j] = t; }
    return new String(out);
  }

  @Override protected void onResume() { super.onResume(); if (!Vault.unlocked()) finish(); }
  @Override public void onUserInteraction() { Vault.touch(); }
}
