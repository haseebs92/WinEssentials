package com.winessentials.app;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.app.assist.AssistStructure;
import android.app.assist.AssistStructure.ViewNode;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Build;
import android.os.CancellationSignal;
import android.service.autofill.AutofillService;
import android.service.autofill.Dataset;
import android.service.autofill.FillCallback;
import android.service.autofill.FillContext;
import android.service.autofill.FillRequest;
import android.service.autofill.FillResponse;
import android.service.autofill.SaveCallback;
import android.service.autofill.SaveInfo;
import android.service.autofill.SaveRequest;
import android.text.InputType;
import android.util.Pair;
import android.view.View;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillValue;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Android autofill (8.0+): finds the username/password fields in any app or browser and offers matching logins.
 * Websites match by domain; apps by remembered choice, then by name (com.spotify.music → "spotify"). A last entry
 * opens the full list (and unlocks first when the vault is locked). After a sign-in Android asks
 * "Save to WinEssentials?"; yes opens SaveActivity, which adds the login (or its new password) and sends it to the PC.
 */
@TargetApi(26)
public final class FillService extends AutofillService {
  private static int requests;

  static final class Fields { AutofillId user, pass, lastText; String web, userText, passText, lastValue; }

  @Override public void onFillRequest(FillRequest req, CancellationSignal cancel, FillCallback cb) {
    rememberPick();
    List<FillContext> ctx = req.getFillContexts();
    AssistStructure st = ctx.get(ctx.size() - 1).getStructure();
    String pkg = st.getActivityComponent().getPackageName();
    if (pkg.equals(getPackageName())) { cb.onSuccess(null); return; }
    Fields f = new Fields();
    for (int i = 0; i < st.getWindowNodeCount(); i++) walk(st.getWindowNodeAt(i).getRootViewNode(), f);
    if (f.user == null && f.pass == null) { cb.onSuccess(null); return; }

    FillResponse.Builder r = new FillResponse.Builder();
    if (f.web == null) { android.os.Bundle s = new android.os.Bundle(); s.putString("pkg", pkg); r.setClientState(s); } // for rememberPick()
    boolean open = Vault.unlocked();
    if (open) {
      Vault.touch();
      int n = 0;
      for (Vault.Item it : matches(this, pkg, f.web)) {
        Dataset d = dataset(this, it, f.user, f.pass);
        if (d != null && n++ < 5) r.addDataset(d);
      }
    }
    Intent i = new Intent(this, PickActivity.class).putExtra("user", f.user).putExtra("pass", f.pass).putExtra("pkg", pkg).putExtra("web", f.web);
    PendingIntent pi = PendingIntent.getActivity(this, ++requests, i, PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    // last row: when locked, the extension's "Unlock WinEssentials" row; when unlocked, its brand footer with "Search all"
    RemoteViews mv = open ? footer(this) : view(this, tile(this, null, 0xff5b6475), "Unlock WinEssentials", "to fill your saved login");
    if (!open) mv.setViewVisibility(R.id.foot, View.VISIBLE);
    Dataset.Builder more = new Dataset.Builder(mv);
    for (AutofillId id : new AutofillId[] { f.user, f.pass }) if (id != null) more.setValue(id, null);
    more.setAuthentication(pi.getIntentSender());
    r.addDataset(more.build());
    if (f.pass != null && Vault.exists(this) && Vault.canEdit(this)) { // offer to save what gets typed here
      AutofillId[] ids = f.user != null ? new AutofillId[] { f.user, f.pass } : new AutofillId[] { f.pass };
      r.setSaveInfo(new SaveInfo.Builder(SaveInfo.SAVE_DATA_TYPE_PASSWORD | (f.user != null ? SaveInfo.SAVE_DATA_TYPE_USERNAME : 0), ids).build());
    }
    cb.onSuccess(r.build());
  }

  /**
   * A login picked straight from the menu in an app: remember it for that app (it's offered first next time, and the
   * login gets the app's icon). Android reports the pick in the history of our last response, keyed by dataset id.
   */
  private void rememberPick() {
    android.service.autofill.FillEventHistory h = getFillEventHistory();
    if (h == null || h.getClientState() == null || h.getEvents() == null) return;
    String pkg = h.getClientState().getString("pkg");
    for (android.service.autofill.FillEventHistory.Event e : h.getEvents())
      if (pkg != null && e.getType() == android.service.autofill.FillEventHistory.Event.TYPE_DATASET_SELECTED && e.getDatasetId() != null
          && !e.getDatasetId().equals(Vault.prefs(this).getString("app:" + pkg, ""))) {
        Vault.prefs(this).edit().putString("app:" + pkg, e.getDatasetId()).apply();
        Context app = getApplicationContext();
        Ui.BG.execute(() -> { if (Vault.addAppIcons(app)) Vault.push(app); });
      }
  }

  /** The user tapped Save on Android's prompt: hand what they typed to SaveActivity (it unlocks the vault if needed). */
  @Override public void onSaveRequest(SaveRequest req, SaveCallback cb) {
    rememberPick();
    List<FillContext> ctx = req.getFillContexts();
    AssistStructure st = ctx.get(ctx.size() - 1).getStructure();
    Fields f = new Fields();
    for (int i = 0; i < st.getWindowNodeCount(); i++) walk(st.getWindowNodeAt(i).getRootViewNode(), f);
    if (f.passText == null || f.passText.isEmpty()) { cb.onSuccess(); return; }
    Intent i = new Intent(this, SaveActivity.class).putExtra("user", f.userText == null ? "" : f.userText).putExtra("pass", f.passText)
        .putExtra("pkg", st.getActivityComponent().getPackageName()).putExtra("web", f.web).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    if (Build.VERSION.SDK_INT >= 28) {
      cb.onSuccess(PendingIntent.getActivity(this, ++requests, i, PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE).getIntentSender());
    } else {
      startActivity(i);
      cb.onSuccess();
    }
  }

  static RemoteViews view(Context c, Bitmap tile, String title, String sub) {
    RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.fill_item);
    v.setImageViewBitmap(R.id.tile, tile);
    v.setTextViewText(R.id.title, title);
    v.setTextViewText(R.id.sub, sub);
    return v;
  }

  private static RemoteViews footer(Context c) {
    RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.fill_item);
    v.setViewVisibility(R.id.row, View.GONE);
    v.setViewVisibility(R.id.foot, View.VISIBLE);
    v.setTextViewText(R.id.more, "Search all");
    return v;
  }

  /** .tile: 28px rounded square, white bold initial on hsl(hue 52% 44%), or the key icon for the unlock row. */
  static Bitmap tile(Context c, String title, int bg) {
    int s = Ui.dp(c, 30);
    Bitmap b = Bitmap.createBitmap(s, s, Bitmap.Config.ARGB_8888);
    Canvas cv = new Canvas(b);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    p.setColor(title == null ? bg : hsl(hue(title), 0.52f, 0.44f));
    cv.drawRoundRect(new RectF(0, 0, s, s), s * 0.25f, s * 0.25f, p);
    if (title == null) {
      android.graphics.drawable.Drawable k = c.getDrawable(R.drawable.ic_key);
      int pad = Math.round(s * 0.22f);
      k.setBounds(pad, pad, s - pad, s - pad);
      k.draw(cv);
    } else {
      String l = "?";
      for (char ch : title.toCharArray()) if (Character.isLetterOrDigit(ch) && ch < 128) { l = String.valueOf(Character.toUpperCase(ch)); break; }
      p.setColor(Color.WHITE);
      p.setTextSize(s * 0.47f);
      p.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
      p.setTextAlign(Paint.Align.CENTER);
      cv.drawText(l, s / 2f, s / 2f - (p.descent() + p.ascent()) / 2, p);
    }
    return b;
  }

  private static int hue(String s) { // same as content.js hue()
    long h = 7;
    for (char ch : s.toCharArray()) h = (h * 31 + ch) & 0xffffffffL;
    return (int) (h % 360);
  }

  private static int hsl(float h, float s, float l) {
    float a = s * Math.min(l, 1 - l);
    int[] o = new int[3];
    int[] n = { 0, 8, 4 };
    for (int i = 0; i < 3; i++) {
      float k = (n[i] + h / 30) % 12;
      o[i] = Math.round(255 * (l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1))));
    }
    return Color.rgb(o[0], o[1], o[2]);
  }

  static Dataset dataset(Context c, Vault.Item it, AutofillId user, AutofillId pass) {
    String u = it.get("username"), p = it.get("password");
    // like the extension: username on top, the login's name under it
    Dataset.Builder b = new Dataset.Builder(view(c, tile(c, it.title, 0), u.isEmpty() ? it.title : u, u.isEmpty() ? "No username" : it.title));
    b.setId(it.id); // reported back when picked (rememberPick)
    boolean any = false;
    if (user != null && !u.isEmpty()) { b.setValue(user, AutofillValue.forText(u)); any = true; }
    if (pass != null && !p.isEmpty()) { b.setValue(pass, AutofillValue.forText(p)); any = true; }
    return any ? b.build() : null;
  }

  private static final Set<String> NOISE = new HashSet<>(Arrays.asList("com", "org", "net", "www", "android", "app", "apps", "mobile",
      "client", "main", "free", "lite", "release", "prod", "beta"));

  /** Logins for this site or app, best first: remembered choice, then domain or name match. */
  static List<Vault.Item> matches(Context c, String pkg, String web) {
    String chosen = web == null ? Vault.prefs(c).getString("app:" + pkg, "") : "";
    String host = web == null ? null : web.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
    List<String> tokens = new ArrayList<>();
    if (web == null) for (String t : pkg.toLowerCase(Locale.ROOT).split("\\.")) if (t.length() >= 3 && !NOISE.contains(t)) tokens.add(t);
    List<Vault.Item> best = new ArrayList<>(), good = new ArrayList<>();
    for (Vault.Item it : Vault.items) {
      if (it.typeIndex != 0) continue;
      if (it.id.equals(chosen)) { best.add(0, it); continue; }
      if (host != null) {
        if (!it.host.isEmpty() && (host.equals(it.host) || host.endsWith("." + it.host) || it.host.endsWith("." + host))) best.add(it);
      } else {
        for (String t : tokens) if (it.host.contains(t) || it.sortKey.contains(t)) { good.add(it); break; }
      }
    }
    best.addAll(good);
    return best;
  }

  private static void walk(ViewNode n, Fields f) {
    if (n == null) return;
    if (f.web == null && n.getWebDomain() != null && !n.getWebDomain().isEmpty()) f.web = n.getWebDomain();
    AutofillId id = n.getAutofillId();
    if (id != null && n.getAutofillType() == View.AUTOFILL_TYPE_TEXT && n.getVisibility() == View.VISIBLE && isInput(n)) {
      AutofillValue av = n.getAutofillValue();
      String val = av != null && av.isText() ? av.getTextValue().toString() : null;
      char k = kind(n);
      if (k == 'p') {
        if (f.pass == null) { f.pass = id; f.passText = val; if (f.user == null) { f.user = f.lastText; f.userText = f.lastValue; } }
      } else if (k == 'u') {
        if (f.user == null) { f.user = id; f.userText = val; }
      } else if (f.pass == null) { f.lastText = id; f.lastValue = val; }
    }
    for (int i = 0; i < n.getChildCount(); i++) walk(n.getChildAt(i), f);
  }

  private static boolean isInput(ViewNode n) {
    if (n.getHtmlInfo() != null) return "input".equalsIgnoreCase(n.getHtmlInfo().getTag());
    String cls = n.getClassName();
    // EditText and subclasses, AutoCompleteTextView (Cue Cinemas' email box), Compose/Material text fields
    return cls != null && (cls.contains("Edit") || cls.contains("AutoComplete") || cls.contains("TextField") || cls.contains("TextInput"));
  }

  private static final String[] USER = { "user", "email", "e-mail", "login", "account", "phone", "mobile", "identifier", "type=email", "type=tel", "cnic" };

  private static boolean any(String w, String... keys) { for (String k : keys) if (w.contains(k)) return true; return false; }

  /**
   * 'p' password, 'u' username/email, 0 anything else. A masked input type decides first; then the field's own id and
   * hint, before Android's other signals, because some apps (Askari) mark the username box as a "visible password"
   * just to turn off keyboard suggestions and tag both boxes "passwordAuto".
   */
  private static char kind(ViewNode n) {
    int t = n.getInputType(), cls = t & InputType.TYPE_MASK_CLASS, var = t & InputType.TYPE_MASK_VARIATION;
    StringBuilder b = new StringBuilder().append(n.getIdEntry()).append(' ').append(n.getHint()).append(' ');
    if (n.getHtmlInfo() != null && n.getHtmlInfo().getAttributes() != null)
      for (Pair<String, String> a : n.getHtmlInfo().getAttributes()) b.append(a.first).append('=').append(a.second).append(' ');
    String own = b.toString().toLowerCase(Locale.ROOT);
    if (cls == InputType.TYPE_CLASS_TEXT && (var == InputType.TYPE_TEXT_VARIATION_PASSWORD || var == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD)
        || cls == InputType.TYPE_CLASS_NUMBER && var == InputType.TYPE_NUMBER_VARIATION_PASSWORD || own.contains("type=password")) return 'p';
    if (own.contains("search")) return 0;
    if (own.contains("pass") && !any(own, "user", "email")) return 'p';
    if (any(own, USER)) return 'u';
    StringBuilder h = new StringBuilder();
    if (n.getAutofillHints() != null) for (String x : n.getAutofillHints()) h.append(x).append(' ');
    String hints = h.toString().toLowerCase(Locale.ROOT);
    if (any(hints, "user", "email", "phone")) return 'u';
    if (hints.contains("password") || cls == InputType.TYPE_CLASS_TEXT && var == InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD) return 'p';
    if (cls == InputType.TYPE_CLASS_TEXT && (var == InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS || var == InputType.TYPE_TEXT_VARIATION_WEB_EMAIL_ADDRESS)) return 'u';
    return 0;
  }
}
