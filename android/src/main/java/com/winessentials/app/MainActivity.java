package com.winessentials.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.autofill.AutofillManager;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.PopupMenu;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Collections;
import java.util.List;

/** Welcome (connect to the PC over Wi-Fi, or Google Drive) → unlock → the vault list with search. */
public final class MainActivity extends Activity {
  private UnlockView unlock;
  private ItemsAdapter adapter;
  private EditText search;
  private TextView status;
  private ImageView syncBtn;
  private String shown = "";
  private static long lastSync;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (BuildConfig.SECURE) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE); // no screenshots or app-switcher previews of passwords
  }

  @Override protected void onStart() {
    super.onStart();
    render();
    if ((PcLink.paired(this) || Drive.connected(this)) && SystemClock.elapsedRealtime() - lastSync > 60_000) sync(false);
    startClipboard();
  }

  /** Shared clipboard: start the background link, asking once for notifications and to skip battery limits. */
  private void startClipboard() {
    if (!PcLink.paired(this) || !ClipService.enabled(this)) return;
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED
        && !Vault.prefs(this).getBoolean("askedNotify", false)) {
      Vault.prefs(this).edit().putBoolean("askedNotify", true).apply();
      requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, 7);
    }
    ClipService.start(this);
    android.os.PowerManager pm = getSystemService(android.os.PowerManager.class);
    if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName()) && !Vault.prefs(this).getBoolean("askedBattery", false)) {
      Vault.prefs(this).edit().putBoolean("askedBattery", true).apply();
      new AlertDialog.Builder(this).setTitle("Keep the shared clipboard running")
          .setMessage("So text you copy on the PC reaches this phone even when WinEssentials is closed, allow it to run in the background.\n\n"
              +"On Xiaomi phones also turn on Autostart for WinEssentials in Settings → Apps.")
          .setPositiveButton("Allow", (d, w) -> {
            try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); } catch (Exception ignored) {}
          }).setNegativeButton("Not now", null).show();
    }
  }

  @Override public void onUserInteraction() { Vault.touch(); }

  private void show(View root) {
    setContentView(root);
    Ui.fitInsets(root);
  }

  private void render() {
    String state = Vault.unlocked() ? "list" : Vault.exists(this) ? "unlock" : "welcome";
    if (state.equals(shown)) { if ("list".equals(state)) adapter.filter(search.getText().toString(), null); return; }
    shown = state;
    if ("welcome".equals(state)) welcome();
    else if ("unlock".equals(state)) { unlock = new UnlockView(this, true, this::render); show(unlock); unlock.start(); }
    else list();
  }

  private void welcome() {
    ScrollView root = new ScrollView(this);
    LinearLayout card = UnlockView.lockCard(root, 0, true);
    TextView t = Ui.text(this, "WinEssentials", 23, R.color.text, true);
    card.addView(t, centered(Ui.dp(this, 14)));
    TextView d = Ui.text(this, "Your passwords from WinEssentials on your PC, with autofill in your phone's apps.", 14.5f, R.color.text2, false);
    d.setGravity(Gravity.CENTER);
    card.addView(d, centered(Ui.dp(this, 6)));

    LinearLayout steps = new LinearLayout(this);
    steps.setOrientation(LinearLayout.VERTICAL);
    steps.setPadding(Ui.dp(this, 14), Ui.dp(this, 12), Ui.dp(this, 14), Ui.dp(this, 12));
    steps.setBackground(Ui.shape(this, Ui.color(this, R.color.field), 12, Ui.color(this, R.color.line2)));
    String[] s = { "On the PC, open Password vault → Settings.", "Under Phone, click Connect phone.", "Tap Connect to my PC below and type the code." };
    for (int i = 0; i < s.length; i++) steps.addView(step(i + 1, s[i]), Ui.wide(i == 0 ? 0 : Ui.dp(this, 8)));
    card.addView(steps, Ui.wide(Ui.dp(this, 20)));

    TextView pc = Ui.button(this, "Connect to my PC", "primary");
    pc.setOnClickListener(v -> pairDialog());
    card.addView(pc, Ui.wide(Ui.dp(this, 18)));
    TextView go = Ui.button(this, Drive.connected(this) ? "Download from Google Drive" : "Use Google Drive instead", "link");
    card.addView(go, Ui.wide(Ui.dp(this, 4)));
    status = Ui.text(this, "", 13, R.color.muted, false);
    status.setGravity(Gravity.CENTER);
    card.addView(status, Ui.wide(Ui.dp(this, 6)));
    go.setOnClickListener(v -> {
      go.setEnabled(false);
      status.setText(Drive.connected(this) ? "Downloading…" : "Sign in with Google in your browser, then come back here.");
      Ui.BG.execute(() -> {
        try {
          if (!Drive.connected(this)) Drive.signIn(this);
          Ui.MAIN.post(() -> status.setText("Downloading your vault…"));
          sync(true);
        } catch (Exception e) {
          Ui.MAIN.post(() -> { go.setEnabled(true); status.setText(e.getMessage()); });
        }
      });
    });
    show(root);
  }

  private View step(int n, String s) {
    LinearLayout row = new LinearLayout(this);
    row.setGravity(Gravity.CENTER_VERTICAL);
    TextView num = Ui.text(this, String.valueOf(n), 12, R.color.accent, true);
    num.setGravity(Gravity.CENTER);
    num.setBackground(Ui.shape(this, Ui.color(this, R.color.accentSoft), 11, 0));
    row.addView(num, new LinearLayout.LayoutParams(Ui.dp(this, 22), Ui.dp(this, 22)));
    TextView t = Ui.text(this, s, 13.5f, R.color.text2, false);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
    lp.leftMargin = Ui.dp(this, 10);
    row.addView(t, lp);
    return row;
  }

  private LinearLayout.LayoutParams centered(int top) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    lp.topMargin = top;
    return lp;
  }

  private void list() {
    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    syncBtn = Ui.iconButton(this, R.drawable.ic_refresh, "Sync now", v -> {
      v.animate().rotationBy(360).setDuration(600).start();
      sync(false);
    });
    ImageView more = Ui.iconButton(this, R.drawable.ic_more, "More", null);
    more.setOnClickListener(v -> menu(more));
    ImageView add = Ui.iconButton(this, R.drawable.ic_plus, "New item", v -> startActivity(new Intent(this, EditActivity.class)));
    add.setVisibility(Vault.canEdit(this) ? View.VISIBLE : View.GONE);
    l.addView(Ui.bar(this, "WinEssentials", false, add, syncBtn,
        Ui.iconButton(this, R.drawable.ic_lock, "Lock", v -> { Vault.lock(); render(); }), more));
    search = Ui.search(this, l, "Search vault");

    ListView lv = new ListView(this);
    lv.setDivider(null);
    lv.setSelector(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
    lv.setClipToPadding(false);
    lv.setPadding(0, Ui.dp(this, 2), 0, Ui.dp(this, 16));
    lv.setFastScrollEnabled(true);
    adapter = new ItemsAdapter();
    lv.setAdapter(adapter);
    lv.setOnItemClickListener((parent, v, i, id) -> {
      Object row = adapter.getItem(i);
      if (row instanceof Vault.Item) startActivity(new Intent(this, ItemActivity.class).putExtra("id", ((Vault.Item) row).id));
    });
    LinearLayout empty = new LinearLayout(this);
    empty.setOrientation(LinearLayout.VERTICAL);
    empty.setGravity(Gravity.CENTER_HORIZONTAL);
    empty.setPadding(0, Ui.dp(this, 56), 0, 0);
    ImageView ei = Ui.icon(this, R.drawable.ic_search, R.color.muted, 52);
    int p = Ui.dp(this, 13);
    ei.setPadding(p, p, p, p);
    ei.setBackground(Ui.shape(this, Ui.color(this, R.color.hover), 16, 0));
    empty.addView(ei);
    empty.addView(Ui.text(this, "No matches", 16, R.color.text, true), centered(Ui.dp(this, 12)));
    empty.addView(Ui.text(this, "Try a different word, or a username or website.", 13.5f, R.color.muted, false), centered(Ui.dp(this, 4)));
    l.addView(empty, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
    lv.setEmptyView(empty);
    l.addView(lv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
    search.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
      public void onTextChanged(CharSequence s, int a, int b, int c) {}
      public void afterTextChanged(Editable s) { adapter.filter(s.toString(), null); }
    });
    adapter.filter("", null);
    show(l);
    Ui.BG.execute(() -> { // icons for logins used in apps
      if (Vault.addAppIcons(this)) { Vault.push(getApplicationContext()); Ui.MAIN.post(() -> { if (adapter != null) adapter.filter(search.getText().toString(), null); }); }
    });
  }

  private void menu(View anchor) {
    PopupMenu m = new PopupMenu(this, anchor);
    if (Build.VERSION.SDK_INT >= 26) m.getMenu().add(0, 3, 0, "Autofill in other apps");
    if (PcLink.paired(this)) m.getMenu().add(0, 5, 0, "Shared clipboard").setCheckable(true).setChecked(ClipService.enabled(this));
    m.getMenu().add(0, 4, 0, PcLink.paired(this) ? "Disconnect from " + PcLink.pcName(this) : "Disconnect Google Drive");
    m.setOnMenuItemClickListener(item -> {
      if (item.getItemId() == 3) autofillSettings();
      else if (item.getItemId() == 4) disconnect();
      else if (item.getItemId() == 5) {
        boolean on = !ClipService.enabled(this);
        Vault.prefs(this).edit().putBoolean("clip", on).apply();
        if (on) startClipboard(); else ClipService.stop(this);
        Toast.makeText(this, on ? "Text copied on the PC now arrives on this phone." : "Shared clipboard off.", Toast.LENGTH_SHORT).show();
      }
      return true;
    });
    m.show();
  }

  private void disconnect() {
    new AlertDialog.Builder(this).setTitle("Disconnect this phone?")
        .setMessage("The vault copy on this phone is removed. You can connect again any time.")
        .setPositiveButton("Disconnect", (d, w) -> {
          Drive.disconnect(this);
          PcLink.forget(this);
          ClipService.stop(this);
          Vault.lock();
          Vault.file(this).delete();
          Vault.prefs(this).edit().remove("quick").apply();
          Keys.drop(Keys.QUICK);
          render();
        }).setNegativeButton("Cancel", null).show();
  }

  /** Downloads the vault (from the PC, or Drive); when it changed, swaps in the new copy. Runs on Ui.BG (call from it or the UI). */
  private void sync(boolean first) {
    Runnable job = () -> {
      String msg = null;
      try {
        msg = Vault.sync(this);
        lastSync = SystemClock.elapsedRealtime();
      } catch (Exception e) {
        msg = first || syncBtn != null && syncBtn.isPressed() ? e.getMessage() : null; // background refresh stays quiet when away from home
      }
      String m = msg;
      Ui.MAIN.post(() -> {
        if (m != null && status != null && "welcome".equals(shown)) status.setText(m);
        else if (m != null) Toast.makeText(this, m, Toast.LENGTH_LONG).show();
        render();
      });
    };
    if (first) job.run(); else Ui.BG.execute(job);
  }

  /** Code from the PC's "Connect phone" window; the PC is found on the Wi-Fi, or typed in if that fails. */
  private void pairDialog() {
    LinearLayout box = new LinearLayout(this);
    box.setOrientation(LinearLayout.VERTICAL);
    int p = Ui.dp(this, 24);
    box.setPadding(p, Ui.dp(this, 4), p, 0);
    TextView intro = Ui.text(this, "Type the code shown in WinEssentials on your PC.", 14, R.color.text2, false);
    box.addView(intro);
    EditText code = Ui.field(this, "000 000", false);
    code.setInputType(InputType.TYPE_CLASS_NUMBER);
    code.setFilters(new InputFilter[] { new InputFilter.LengthFilter(6) });
    code.setGravity(Gravity.CENTER);
    code.setTextSize(26);
    code.setLetterSpacing(0.3f);
    code.setTypeface(android.graphics.Typeface.MONOSPACE);
    box.addView(code, Ui.wide(Ui.dp(this, 14)));
    EditText addr = Ui.field(this, "PC address (only if it isn't found)", false);
    addr.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
    addr.setTextSize(14);
    box.addView(addr, Ui.wide(Ui.dp(this, 10)));
    TextView note = Ui.text(this, "", 13, R.color.muted, false);
    box.addView(note, Ui.wide(Ui.dp(this, 10)));
    AlertDialog dlg = new AlertDialog.Builder(this).setTitle("Connect to my PC").setView(box)
        .setPositiveButton("Connect", null).setNegativeButton("Cancel", null).create();
    dlg.setOnShowListener(x -> dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
      String c = code.getText().toString().trim();
      String a = addr.getText().toString().trim().replaceFirst("^https?://", "").replaceFirst("[:/].*$", "");
      note.setTextColor(Ui.color(this, R.color.muted));
      if (c.length() != 6) { note.setText("Type the 6 digits shown on the PC."); return; }
      v.setEnabled(false);
      note.setText(a.isEmpty() ? "Looking for your PC on this Wi-Fi…" : "Connecting…");
      Ui.BG.execute(() -> {
        String err;
        try {
          List<String> hosts = a.isEmpty() ? PcLink.find() : Collections.singletonList(a);
          if (hosts.isEmpty()) throw new Exception("Couldn't find your PC. Check both are on the same Wi-Fi, or type the PC address shown in its Connect phone window.");
          Exception last = null;
          for (String h : hosts) { try { PcLink.pair(this, h, c); last = null; break; } catch (Exception e) { last = e; } }
          if (last != null) throw last;
          Ui.MAIN.post(() -> { dlg.dismiss(); if (status != null) status.setText("Connected. Downloading your vault…"); });
          sync(true);
          return;
        } catch (Exception e) { err = e.getMessage(); }
        String m = err;
        Ui.MAIN.post(() -> { v.setEnabled(true); note.setTextColor(Ui.color(this, R.color.danger)); note.setText(m); });
      });
    }));
    dlg.show();
  }

  private void autofillSettings() {
    if (Build.VERSION.SDK_INT < 26) return;
    AutofillManager am = getSystemService(AutofillManager.class);
    if (am != null && am.hasEnabledAutofillServices()) { Toast.makeText(this, "WinEssentials is already your autofill service.", Toast.LENGTH_LONG).show(); return; }
    try {
      startActivity(new Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE, Uri.parse("package:" + getPackageName())));
    } catch (Exception e) {
      Toast.makeText(this, "Open Settings → Passwords & autofill → Autofill service, and pick WinEssentials.", Toast.LENGTH_LONG).show();
    }
  }

  @Override protected void onActivityResult(int req, int code, Intent data) {
    if (unlock != null) unlock.result(req, code);
  }
}
