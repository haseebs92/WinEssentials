package com.winessentials.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Toast;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Opened when you tap Save on Android's "Save to WinEssentials?" prompt after signing in to an app or site.
 * Unlocks if needed, then adds the login, or updates the password of the login it matches (same app/site and username).
 */
public final class SaveActivity extends Activity {
  private UnlockView unlock;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (BuildConfig.SECURE) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    if (Vault.unlocked()) save();
    else {
      getWindow().setBackgroundDrawableResource(R.color.bg);
      unlock = new UnlockView(this, false, this::save); setContentView(unlock); Ui.fitInsets(unlock); unlock.start();
    }
  }

  private void save() {
    unlock = null;
    Intent in = getIntent();
    String user = in.getStringExtra("user"), pass = in.getStringExtra("pass"), pkg = in.getStringExtra("pkg"), web = in.getStringExtra("web");
    Vault.Item hit = null;
    for (Vault.Item it : FillService.matches(this, pkg, web)) if (it.get("username").equals(user)) { hit = it; break; }
    if (hit != null && hit.get("password").equals(pass)) { done("Already saved in WinEssentials"); return; }
    boolean update = hit != null;
    try {
      JSONObject j = update ? new JSONObject(hit.json.toString())
          : new JSONObject().put("type", "login").put("title", web != null ? web.replaceFirst("^www\\.", "") : appName(pkg))
              .put("username", user).put("url", web != null ? "https://" + web : "androidapp://" + pkg);
      j.put("password", pass);
      Ui.BG.execute(() -> {
        String m;
        try {
          String id = Vault.put(this, j);
          if (web == null) { Vault.prefs(this).edit().putString("app:" + pkg, id).apply(); Vault.addAppIcons(this); } // fill this app with it next time, with its icon
          m = update ? "Password updated in WinEssentials" : "Saved to WinEssentials";
          Vault.push(getApplicationContext());
        } catch (Exception e) { m = e.getMessage(); }
        String msg = m;
        Ui.MAIN.post(() -> done(msg));
      });
    } catch (Exception e) { done(e.getMessage()); }
  }

  private String appName(String pkg) {
    try {
      PackageManager pm = getPackageManager();
      return pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString();
    } catch (Exception e) { // not visible to us (Android 11+): best word of the package name, com.spotify.music -> Spotify
      String best = pkg;
      for (String t : pkg.split("\\.")) if (t.length() >= 3 && !t.matches("com|org|net|android|app|apps|mobile")) { best = t; break; }
      return best.substring(0, 1).toUpperCase(Locale.ROOT) + best.substring(1);
    }
  }

  private void done(String msg) {
    Toast.makeText(this, msg, Toast.LENGTH_SHORT).show();
    finish();
  }

  @Override protected void onActivityResult(int req, int code, Intent data) {
    if (unlock != null) unlock.result(req, code);
  }
}
