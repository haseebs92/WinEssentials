package com.winessentials.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.security.keystore.UserNotAuthenticatedException;
import android.view.Gravity;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Unlock screen, shared by the app and the autofill picker, styled like the PC's lock screen (.lock-card).
 * Master password (scrypt: a few seconds on an old phone), or the phone's own screen lock (PIN, pattern or
 * fingerprint) once that's set up. The host activity forwards onActivityResult here.
 */
final class UnlockView extends ScrollView {
  interface Done { void unlocked(); }
  static final int REQ_CONFIRM = 41, REQ_SETUP = 42;

  private final Activity a;
  private final Done done;
  private final boolean offerQuick;
  private final EditText pw;
  private final TextView go, quick, status;

  /** The lock-screen layout: soft accent glow at the top, one centered card. Returns the card to fill. */
  static LinearLayout lockCard(ScrollView root, int iconRes, boolean logo) {
    Context c = root.getContext();
    root.setFillViewport(true);
    GradientDrawable glow = new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
        new int[] { Ui.color(c, R.color.accentSoft), Ui.color(c, R.color.bg), Ui.color(c, R.color.bg) });
    root.setBackground(glow);
    FrameLayout center = new FrameLayout(c);
    int m = Ui.dp(c, 18);
    center.setPadding(m, m, m, m);
    root.addView(center, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    LinearLayout card = Ui.card(c);
    card.setBackground(Ui.shape(c, Ui.color(c, R.color.panel), 18, Ui.color(c, R.color.line)));
    card.setElevation(Ui.dp(c, 6));
    card.setGravity(Gravity.CENTER_HORIZONTAL);
    card.setPadding(Ui.dp(c, 26), Ui.dp(c, 30), Ui.dp(c, 26), Ui.dp(c, 22));
    FrameLayout.LayoutParams cp = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
    center.addView(card, cp);
    if (logo) {
      ImageView l = new ImageView(c);
      l.setImageResource(R.mipmap.ic_launcher);
      card.addView(l, new LinearLayout.LayoutParams(Ui.dp(c, 64), Ui.dp(c, 64)));
    } else { // .lock-icon: accent icon on a soft accent square
      ImageView i = Ui.icon(c, iconRes, R.color.accent, 58);
      int p = Ui.dp(c, 15);
      i.setPadding(p, p, p, p);
      i.setBackground(Ui.shape(c, Ui.color(c, R.color.accentSoft), 16, 0));
      card.addView(i);
    }
    return card;
  }

  UnlockView(Activity a, boolean offerQuick, Done done) {
    super(a);
    this.a = a; this.done = done; this.offerQuick = offerQuick;
    LinearLayout card = lockCard(this, R.drawable.ic_lock, false);

    TextView title = Ui.text(a, "Unlock your vault", 21, R.color.text, true);
    card.addView(title, center(Ui.dp(a, 16)));
    TextView hint = Ui.text(a, "Enter the master password you use in WinEssentials on your PC.", 14, R.color.muted, false);
    hint.setGravity(Gravity.CENTER);
    card.addView(hint, center(Ui.dp(a, 6)));

    pw = Ui.field(a, "Master password", true);
    pw.setImeOptions(EditorInfo.IME_ACTION_GO);
    pw.setOnEditorActionListener((v, id, e) -> { master(); return true; });
    card.addView(pw, Ui.wide(Ui.dp(a, 22)));

    go = Ui.button(a, "Unlock", "primary");
    go.setOnClickListener(v -> master());
    card.addView(go, Ui.wide(Ui.dp(a, 12)));

    quick = Ui.button(a, "Use screen lock", "link");
    quick.setOnClickListener(v -> quickUnlock());
    quick.setVisibility(quickReady() ? VISIBLE : GONE);
    card.addView(quick, Ui.wide(Ui.dp(a, 4)));

    status = Ui.text(a, "", 13, R.color.muted, false);
    status.setGravity(Gravity.CENTER);
    card.addView(status, Ui.wide(Ui.dp(a, 8)));
  }

  private LinearLayout.LayoutParams center(int top) {
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    lp.topMargin = top;
    return lp;
  }

  /** Call when shown: goes straight to screen-lock unlock when it's set up. */
  void start() {
    if (quickReady()) quickUnlock();
    else focus();
  }

  private void focus() {
    pw.requestFocus();
    pw.postDelayed(() -> ((InputMethodManager) a.getSystemService(Context.INPUT_METHOD_SERVICE)).showSoftInput(pw, 0), 150);
  }

  private boolean quickReady() {
    return Vault.prefs(a).contains("quick") && ((KeyguardManager) a.getSystemService(Context.KEYGUARD_SERVICE)).isDeviceSecure();
  }

  private void busy(boolean on, String msg, boolean error) {
    pw.setEnabled(!on); go.setEnabled(!on); quick.setEnabled(!on);
    go.setAlpha(on ? 0.6f : 1f);
    go.setText(on && !msg.isEmpty() ? "Unlocking…" : "Unlock");
    status.setTextColor(Ui.color(a, error ? R.color.danger : R.color.muted));
    status.setText(msg);
  }

  private void master() {
    String password = pw.getText().toString();
    if (password.isEmpty()) return;
    ((InputMethodManager) a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(pw.getWindowToken(), 0);
    busy(true, "This takes a few seconds on older phones.", false);
    Ui.BG.execute(() -> {
      try {
        byte[] k = Vault.derive(Vault.read(a), password);
        Vault.open(a, k);
        Ui.MAIN.post(() -> {
          pw.setText("");
          busy(false, "", false);
          if (offerQuick && !Vault.prefs(a).contains("quick") && ((KeyguardManager) a.getSystemService(Context.KEYGUARD_SERVICE)).isDeviceSecure()) askQuick();
          else done.unlocked();
        });
      } catch (Exception e) {
        Ui.MAIN.post(() -> { busy(false, e.getMessage(), true); focus(); });
      }
    });
  }

  private void quickUnlock() {
    busy(true, "", false);
    Ui.BG.execute(() -> {
      try {
        byte[] k = Keys.open(Keys.QUICK, Vault.prefs(a).getString("quick", ""));
        Vault.open(a, k);
        Ui.MAIN.post(() -> { busy(false, "", false); done.unlocked(); });
      } catch (UserNotAuthenticatedException e) {
        Ui.MAIN.post(() -> { busy(false, "", false); confirm(REQ_CONFIRM); });
      } catch (Exception e) { // lock screen changed, or the master password was changed on the PC
        Vault.prefs(a).edit().remove("quick").apply();
        Keys.drop(Keys.QUICK);
        Ui.MAIN.post(() -> { busy(false, "Enter your master password once to turn screen-lock unlock back on.", false); quick.setVisibility(GONE); focus(); });
      }
    });
  }

  private void askQuick() {
    new AlertDialog.Builder(a)
        .setTitle("Unlock faster next time?")
        .setMessage("Use your phone's screen lock (PIN, pattern or fingerprint) instead of typing your master password.")
        .setPositiveButton("Use screen lock", (d, w) -> setupQuick())
        .setNegativeButton("Not now", (d, w) -> done.unlocked())
        .setOnCancelListener(d -> done.unlocked())
        .show();
  }

  private void setupQuick() {
    Ui.BG.execute(() -> {
      try {
        Vault.prefs(a).edit().putString("quick", Keys.seal(Keys.QUICK, Vault.keyCopy())).apply();
        Ui.MAIN.post(done::unlocked);
      } catch (UserNotAuthenticatedException e) {
        Ui.MAIN.post(() -> confirm(REQ_SETUP));
      } catch (Exception e) {
        Ui.MAIN.post(done::unlocked);
      }
    });
  }

  private void confirm(int req) {
    Intent i = ((KeyguardManager) a.getSystemService(Context.KEYGUARD_SERVICE)).createConfirmDeviceCredentialIntent("Unlock WinEssentials", null);
    if (i == null) { if (req == REQ_SETUP) done.unlocked(); else focus(); return; }
    a.startActivityForResult(i, req);
  }

  /** Forwarded from the activity. */
  void result(int req, int code) {
    boolean ok = code == Activity.RESULT_OK;
    if (req == REQ_CONFIRM) { if (ok) quickUnlock(); else focus(); }
    else if (req == REQ_SETUP) { if (ok) setupQuick(); else done.unlocked(); }
  }

}
