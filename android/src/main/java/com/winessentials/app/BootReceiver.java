package com.winessentials.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the shared clipboard after a restart or an app update, so it works without opening the app. */
public final class BootReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) { ClipService.start(c); }
}
