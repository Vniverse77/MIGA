package com.vniverse77.miga

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

// Background connection (no Google services, no third party): a foreground service whose only job is to keep this
// app's process at foreground priority and the CPU awake enough for the web view's relay connection (a WebSocket
// opened by the page itself) to keep running while the app is in the background. The page decides what is a new
// message and asks MainActivity to post the notification, so the service never sees a key or a message.
// It shows one quiet, ongoing notification ("MIGA is connected"); its channel can be hidden in the system settings.
class MigaService : Service() {
  private var lock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    ensureChannels(this)
    val note = statusNote(this)
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(SERVICE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
    } else {
      startForeground(SERVICE_ID, note)
    }
    if (lock == null) {
      // A partial wake lock keeps the CPU running so the page's keep-alive pings are not delayed while the screen is off.
      lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "miga:connection").apply { setReferenceCounted(false); acquire() }
    }
    markBackgroundRun(this)
    // Without its page this process has nothing to do; MigaWatchService covers the closed app.
    return START_NOT_STICKY
  }

  // Swiping the app from recent apps destroys the web view that holds the connection, so there is nothing left to
  // keep alive: stop. MigaWatchService (its own process) goes on and keeps the same "connected" notification.
  override fun onTaskRemoved(rootIntent: Intent?) {
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    lock?.let { if (it.isHeld) it.release() }
    lock = null
    super.onDestroy()
  }

  companion object {
    const val CHANNEL_SERVICE = "miga_connection"
    const val CHANNEL_MESSAGES = "miga_messages"
    // Both services show this one notification: Android keeps it while either of them runs.
    const val SERVICE_ID = 1

    fun statusNote(context: Context): Notification {
      val open = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      return NotificationCompat.Builder(context, CHANNEL_SERVICE)
        .setSmallIcon(R.drawable.ic_stat_miga)
        .setContentTitle(context.getString(R.string.miga_service_title))
        .setContentText(context.getString(R.string.miga_service_text))
        .setOngoing(true)
        .setShowWhen(false)
        .setSilent(true)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setContentIntent(open)
        .build()
    }

    fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_SERVICE, context.getString(R.string.miga_channel_service), NotificationManager.IMPORTANCE_MIN).apply {
          description = context.getString(R.string.miga_channel_service_desc)
          setShowBadge(false)
        }
      )
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_MESSAGES, context.getString(R.string.miga_channel_messages), NotificationManager.IMPORTANCE_HIGH).apply {
          setShowBadge(true)
        }
      )
    }

    fun canNotify(context: Context): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    // Shared message notification builder used by MainActivity, MigaWatchService wakeups and the notification check test.
    fun postMessageNote(
      context: Context,
      tag: String,
      noteId: Int,
      title: String,
      body: String,
      quiet: Boolean = false,
      openTag: String = tag
    ): Boolean {
      if (!canNotify(context)) return false
      ensureChannels(context)
      // Extras do not distinguish pending intents. Keep the tag out of system action logs.
      val route = java.util.UUID.nameUUIDFromBytes("$noteId:$tag:$openTag".toByteArray())
      val openIntent = Intent(context, MainActivity::class.java)
        .setAction("${context.packageName}.OPEN.$route")
        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra("miga_tag", openTag)
      val open = PendingIntent.getActivity(
        context, noteId, openIntent,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
      )
      val note = NotificationCompat.Builder(context, CHANNEL_MESSAGES)
        .setSmallIcon(R.drawable.ic_stat_miga)
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setSilent(quiet)
        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setOnlyAlertOnce(false)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setContentIntent(open)
        .build()
      return try {
        NotificationManagerCompat.from(context).notify(tag, noteId, note)
        true
      } catch (_: SecurityException) {
        false
      }
    }

    // Stored in a tiny file (not SharedPreferences) so MainActivity and :watch always read the latest value across processes.
    private const val WATCH_SEEN_FILE = "miga_watch_seen.txt"

    fun markBackgroundRun(context: Context, nowMs: Long = System.currentTimeMillis()) {
      try {
        val tmp = java.io.File(context.filesDir, "$WATCH_SEEN_FILE.tmp")
        val dst = java.io.File(context.filesDir, WATCH_SEEN_FILE)
        tmp.writeText(nowMs.toString())
        if (!tmp.renameTo(dst)) dst.writeText(nowMs.toString())
      } catch (_: Exception) {
      }
    }

    fun clearBackgroundRun(context: Context) {
      try {
        java.io.File(context.filesDir, WATCH_SEEN_FILE).delete()
        java.io.File(context.filesDir, "$WATCH_SEEN_FILE.tmp").delete()
      } catch (_: Exception) {
      }
    }

    fun lastBackgroundRun(context: Context): Long {
      return try {
        val f = java.io.File(context.filesDir, WATCH_SEEN_FILE)
        if (!f.exists()) 0L else f.readText().trim().toLongOrNull() ?: 0L
      } catch (_: Exception) {
        0L
      }
    }
  }
}
