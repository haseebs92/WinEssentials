package com.winessentials.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;

/** Serves the last image copied on the PC (content://com.winessentials.app.clip/<name>.png) so other apps can paste it. */
public final class ClipProvider extends ContentProvider {
  private static File dir(Context c) { File d = new File(c.getCacheDir(), "clip"); d.mkdirs(); return d; }

  /** Keeps only the newest image; each gets a new name so apps don't paste a cached older one. */
  static Uri save(Context c, byte[] png) throws Exception {
    File[] old = dir(c).listFiles();
    if (old != null) for (File f : old) f.delete();
    String name = "pc-image-" + System.currentTimeMillis() + ".png";
    try (FileOutputStream o = new FileOutputStream(new File(dir(c), name))) { o.write(png); }
    return Uri.parse("content://com.winessentials.app.clip/" + name);
  }

  private File file(Uri u) throws FileNotFoundException {
    String n = u.getLastPathSegment();
    if (n == null || !n.matches("pc-image-[0-9]+[.]png")) throw new FileNotFoundException();
    File f = new File(dir(getContext()), n);
    if (!f.exists()) throw new FileNotFoundException();
    return f;
  }

  @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
    return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.MODE_READ_ONLY);
  }
  @Override public String getType(Uri u) { return "image/png"; }
  @Override public Cursor query(Uri u, String[] cols, String sel, String[] args, String sort) {
    MatrixCursor m = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
    try { File f = file(u); m.addRow(new Object[] { f.getName(), f.length() }); } catch (FileNotFoundException ignored) {}
    return m;
  }
  @Override public boolean onCreate() { return true; }
  @Override public Uri insert(Uri u, ContentValues v) { return null; }
  @Override public int delete(Uri u, String s, String[] a) { return 0; }
  @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
