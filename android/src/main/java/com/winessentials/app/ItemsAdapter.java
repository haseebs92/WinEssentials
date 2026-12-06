package com.winessentials.app;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.ImageView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** The vault list, in sections by type (Logins, Secure notes, ...), with optional suggestions on top. Rows are recycled. */
final class ItemsAdapter extends BaseAdapter {
  private final List<Object> rows = new ArrayList<>(); // String = section header, Item = entry
  boolean loginsOnly;

  void filter(String query, Set<String> suggested) {
    rows.clear();
    String[] terms = query.trim().toLowerCase(Locale.ROOT).split("\\s+");
    List<Vault.Item> top = new ArrayList<>();
    int section = -1, head = -1, n = 0;
    for (Vault.Item it : Vault.items) {
      if (loginsOnly && it.typeIndex != 0) continue;
      boolean hit = true;
      for (String t : terms) if (!t.isEmpty() && !it.search.contains(t)) { hit = false; break; }
      if (!hit) continue;
      if (suggested != null && suggested.contains(it.id)) { top.add(it); continue; }
      if (it.typeIndex != section) {
        if (head >= 0) rows.set(head, rows.get(head) + " · " + n);
        section = it.typeIndex; head = rows.size(); n = 0;
        rows.add(Vault.PLURAL[section]);
      }
      rows.add(it);
      n++;
    }
    if (head >= 0) rows.set(head, rows.get(head) + " · " + n);
    if (!top.isEmpty()) { rows.add(0, "Suggested"); rows.addAll(1, top); }
    notifyDataSetChanged();
  }

  @Override public int getCount() { return rows.size(); }
  @Override public Object getItem(int i) { return rows.get(i); }
  @Override public long getItemId(int i) { return i; }
  @Override public int getViewTypeCount() { return 2; }
  @Override public int getItemViewType(int i) { return rows.get(i) instanceof String ? 0 : 1; }
  @Override public boolean isEnabled(int i) { return !(rows.get(i) instanceof String); }

  private static final class Holder { TextView letter, title, sub; ImageView icon, star; }

  @Override public View getView(int i, View v, ViewGroup parent) {
    Object row = rows.get(i);
    if (row instanceof String) {
      if (v == null) v = LayoutInflater.from(parent.getContext()).inflate(R.layout.header, parent, false);
      ((TextView) v).setText((String) row);
      return v;
    }
    Holder h;
    if (v == null) {
      v = LayoutInflater.from(parent.getContext()).inflate(R.layout.row, parent, false);
      h = new Holder();
      h.letter = v.findViewById(R.id.letter); h.icon = v.findViewById(R.id.icon);
      h.title = v.findViewById(R.id.title); h.sub = v.findViewById(R.id.sub); h.star = v.findViewById(R.id.star);
      v.setTag(h);
    } else h = (Holder) v.getTag();
    Vault.Item it = (Vault.Item) row;
    h.title.setText(it.title);
    h.sub.setText(it.sub.isEmpty() ? " " : it.sub);
    h.star.setVisibility(it.favorite ? View.VISIBLE : View.GONE);
    Ui.tile(h.icon, h.letter, it, 10);
    return v;
  }
}
