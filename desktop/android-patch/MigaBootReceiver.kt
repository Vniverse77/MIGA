package com.vniverse77.miga

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

// Starts the closed-app watcher (MigaWatchService) again after a phone restart and after an app update, without the
// person having to open MIGA first. Both events stop every process of the app; before this receiver nothing announced
// new messages until the next opening, and Play updates the app in the background.
//
// It runs in the watcher's process (":watch", see apply.sh), so the app's own process and its web view are not started.
// Nothing happens unless the page set up the watcher before (address, relay and token in "miga_watch") and
// "Background connection" is on. Android allows a foreground service to start from these two broadcasts.
class MigaBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action !in STARTS) return
    if (!context.getSharedPreferences("miga", Context.MODE_PRIVATE).getBoolean("bg", true)) return
    val watch = context.getSharedPreferences("miga_watch", Context.MODE_PRIVATE)
    val ready = !watch.getString("url", "").isNullOrBlank() &&
      !watch.getString("address", "").isNullOrBlank() &&
      (watch.getString("token", "") ?: "").length >= 32
    if (!ready) return
    try {
      ContextCompat.startForegroundService(
        context,
        Intent(context, MigaWatchService::class.java).setAction(MigaWatchService.ACTION_UI_DESTROYED)
      )
    } catch (_: Exception) {
      // Refused by the system (for example a vendor's autostart block); the next opening of the app starts it.
    }
  }

  companion object {
    private val STARTS = setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)
  }
}
