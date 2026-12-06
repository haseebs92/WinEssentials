package com.winessentials.app;

import android.annotation.TargetApi;
import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.service.autofill.Dataset;
import android.text.Editable;
import android.text.TextWatcher;
import android.view.View;
import android.view.WindowManager;
import android.view.autofill.AutofillId;
import android.view.autofill.AutofillManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.Toast;
import java.util.HashSet;
import java.util.Set;

/** Opened from the autofill menu: unlock if needed, then pick a login (matches first). The pick is remembered for apps. */
@TargetApi(26)
public final class PickActivity extends Activity {
  private UnlockView unlock;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    if (BuildConfig.SECURE) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    setResult(RESULT_CANCELED);
    if (Vault.unlocked()) list();
    else if (!Vault.exists(this)) { Toast.makeText(this, "Open WinEssentials and connect Google Drive first.", Toast.LENGTH_LONG).show(); finish(); }
    else { unlock = new UnlockView(this, false, this::list); setContentView(unlock); Ui.fitInsets(unlock); unlock.start(); }
  }

  private void list() {
    unlock = null;
    String pkg = getIntent().getStringExtra("pkg"), web = getIntent().getStringExtra("web");
    AutofillId user = getIntent().getParcelableExtra("user"), pass = getIntent().getParcelableExtra("pass");
    Set<String> suggested = new HashSet<>();
    for (Vault.Item it : FillService.matches(this, pkg, web)) suggested.add(it.id);

    LinearLayout l = new LinearLayout(this);
    l.setOrientation(LinearLayout.VERTICAL);
    l.addView(Ui.bar(this, web != null ? "Fill " + web : "Choose a login", true));
    EditText search = Ui.search(this, l, "Search logins");
    ListView lv = new ListView(this);
    lv.setDivider(null);
    lv.setSelector(new android.graphics.drawable.ColorDrawable(0));
    lv.setClipToPadding(false);
    lv.setPadding(0, Ui.dp(this, 2), 0, Ui.dp(this, 16));
    ItemsAdapter adapter = new ItemsAdapter();
    adapter.loginsOnly = true;
    lv.setAdapter(adapter);
    l.addView(lv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
    search.addTextChangedListener(new TextWatcher() {
      public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
      public void onTextChanged(CharSequence s, int a, int b, int c) {}
      public void afterTextChanged(Editable s) { adapter.filter(s.toString(), suggested); }
    });
    adapter.filter("", suggested);
    lv.setOnItemClickListener((parent, v, i, id) -> {
      Object row = adapter.getItem(i);
      if (!(row instanceof Vault.Item)) return;
      Vault.Item it = (Vault.Item) row;
      Dataset d = FillService.dataset(this, it, user, pass);
      if (d == null) { Toast.makeText(this, "That login has no username or password.", Toast.LENGTH_SHORT).show(); return; }
      if (web == null && pkg != null) {
        Vault.prefs(this).edit().putString("app:" + pkg, it.id).apply();
        android.content.Context app = getApplicationContext();
        Ui.BG.execute(() -> { if (Vault.addAppIcons(app)) Vault.push(app); });
      }
      Vault.touch();
      setResult(RESULT_OK, new Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, d));
      finish();
    });
    setContentView(l);
    Ui.fitInsets(l);
  }

  @Override protected void onActivityResult(int req, int code, Intent data) {
    if (unlock != null) unlock.result(req, code);
  }
}
