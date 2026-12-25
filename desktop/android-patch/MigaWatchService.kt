package com.vniverse77.miga

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

// Tells the person about new messages while the app itself is closed (no Google services, no third party).
// It holds a read-only connection to the relay with an opaque token: no key and no message ever reaches native code,
// it only hears "something arrived" ({t:"wake", from, id, ts}) and shows a generic notification.
//
// It runs in its own process (android:process=":watch"). Closing the app's window ends the app's process; a watcher in
// there would count as a crashing service, and Android delays the restart of those by up to 30 minutes.
// So everything the app has to say arrives as an intent, and only this process touches the "miga_watch" preferences.
class MigaWatchService : Service() {
  private var lock: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private val client = OkHttpClient.Builder()
    .pingInterval(25, TimeUnit.SECONDS)
    .connectTimeout(15, TimeUnit.SECONDS)
    .readTimeout(0, TimeUnit.MILLISECONDS)
    .build()

  private var ws: WebSocket? = null
  private var pendingWs: WebSocket? = null
  private var generation = 0
  private var connecting = false
  private var destroyed = false
  private var backoffMs = MIN_BACKOFF_MS
  private var netCallback: ConnectivityManager.NetworkCallback? = null
  private var testRunnable: Runnable? = null
  // A fresh service has no authority to connect until a normal watcher start.
  private var testOnly = true

  private val pingRunnable = object : Runnable {
    override fun run() {
      val sock = ws ?: return
      sock.send("""{"t":"ping"}""")
      MigaService.markBackgroundRun(this@MigaWatchService)
      handler.postDelayed(this, JSON_PING_MS)
    }
  }

  private val reconnectRunnable = Runnable { ensureSocket() }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    registerNetCallback()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_UI_FOREGROUND -> {
        uiState = UiState.FOREGROUND
        NotificationManagerCompat.from(this).cancel(WAKE_TAG, WAKE_NOTE_ID)
      }
      ACTION_UI_BACKGROUND -> uiState = UiState.BACKGROUND
      ACTION_UI_DESTROYED -> uiState = UiState.DESTROYED
      ACTION_HANDLED -> markHandled(intent.getStringExtra(EXTRA_ID) ?: "")
      ACTION_CONFIGURE -> configure(intent)
      ACTION_TEST_NOTIFY -> return scheduleTest(intent)
      ACTION_CLEAR -> {
        testOnly = true
        handler.removeCallbacksAndMessages(null)
        testRunnable = null
        closeSocket()
        handledIds.clear()
        notifiedIds.clear()
        watchPrefs().edit().clear().commit()
        MigaService.clearBackgroundRun(this)
        NotificationManagerCompat.from(this).cancel(WAKE_TAG, WAKE_NOTE_ID)
        NotificationManagerCompat.from(this).cancel(TEST_TAG, TEST_NOTE_ID)
        stopSelf()
        return START_NOT_STICKY
      }
    }

    if (loadWatchConfig() == null) {
      testOnly = true
      closeSocket()
      if (testRunnable == null) stopSelf()
      return START_NOT_STICKY
    }

    testOnly = false
    if (!enterForeground()) return START_NOT_STICKY
    MigaService.markBackgroundRun(this)
    ensureSocket()
    return START_STICKY
  }

  private fun enterForeground(): Boolean {
    MigaService.ensureChannels(this)
    val note = MigaService.statusNote(this)
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(MigaService.SERVICE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(MigaService.SERVICE_ID, note)
      }
    } catch (_: IllegalStateException) {
      // Android 12+ may refuse a start from the background; the next opening of the app starts it again.
      stopSelf()
      return false
    }
    if (lock == null) {
      lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "miga:watch").apply { setReferenceCounted(false); acquire() }
    }
    return true
  }

  // Fires the delayed test notification on the same message channel, even if the screen is locked or the app was closed.
  private fun scheduleTest(intent: Intent): Int {
    val title = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "MIGA"
    val body = intent.getStringExtra(EXTRA_BODY)?.takeIf { it.isNotBlank() } ?: getString(R.string.miga_new_message)
    val delayMs = intent.getLongExtra(EXTRA_DELAY_MS, 15_000L).coerceIn(1_000L, 60_000L)
    if (!enterForeground()) return START_NOT_STICKY
    testRunnable?.let { handler.removeCallbacks(it) }
    val run = Runnable {
      testRunnable = null
      if (!destroyed) {
        MigaService.postMessageNote(this, TEST_TAG, TEST_NOTE_ID, title, body, false, TEST_TAG)
      }
      if (testOnly) stopSelf()
    }
    testRunnable = run
    handler.postDelayed(run, delayMs)
    return if (testOnly) START_NOT_STICKY else START_STICKY
  }

  private fun configure(intent: Intent) {
    val existing = loadWatchConfig()
    val url = intent.getStringExtra(EXTRA_URL) ?: ""
    val address = intent.getStringExtra(EXTRA_ADDRESS) ?: ""
    val token = intent.getStringExtra(EXTRA_TOKEN) ?: ""
    val next = WatchConfig(url, address, token)
    if (!next.valid() && existing == null) return
    val edit = watchPrefs().edit()
    intent.getStringExtra(EXTRA_QUIET)?.let { edit.putString("quiet", it) }
    val changed = next.valid() && next != existing
    if (changed) edit.putString("url", url).putString("address", address).putString("token", token)
    edit.apply()
    if (changed) closeSocket()
  }

  // Keeping the service running after task removal is the point of MIGA closed-app wakeups.
  override fun onTaskRemoved(rootIntent: Intent?) {
    uiState = UiState.DESTROYED
    if (!testOnly) ensureSocket()
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    destroyed = true
    handler.removeCallbacksAndMessages(null)
    unregisterNetCallback()
    closeSocket()
    client.dispatcher.executorService.shutdown()
    lock?.let { if (it.isHeld) it.release() }
    lock = null
    super.onDestroy()
  }

  private fun registerNetCallback() {
    if (Build.VERSION.SDK_INT < 24) return
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    val cb = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        handler.post {
          if (!destroyed) {
            backoffMs = MIN_BACKOFF_MS
            ensureSocket()
          }
        }
      }
    }
    try {
      cm.registerDefaultNetworkCallback(cb)
      netCallback = cb
    } catch (_: Exception) {
      // Best-effort network observer; timed backoff still recovers.
    }
  }

  private fun unregisterNetCallback() {
    val cb = netCallback ?: return
    netCallback = null
    if (Build.VERSION.SDK_INT < 24) return
    try {
      val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
      cm?.unregisterNetworkCallback(cb)
    } catch (_: Exception) {
    }
  }

  private fun closeSocket() {
    generation++
    handler.removeCallbacks(pingRunnable)
    handler.removeCallbacks(reconnectRunnable)
    connecting = false
    pendingWs?.close(1000, "reset")
    pendingWs = null
    ws?.close(1000, "reset")
    ws = null
  }

  private fun scheduleReconnect() {
    if (destroyed) return
    if (loadWatchConfig() == null) return
    handler.removeCallbacks(reconnectRunnable)
    handler.postDelayed(reconnectRunnable, backoffMs)
    backoffMs = minOf(backoffMs * 2, MAX_BACKOFF_MS)
  }

  private fun ensureSocket() {
    if (testOnly || destroyed || ws != null || connecting) return
    val cfg = loadWatchConfig() ?: return
    // OkHttp's Request.Builder validates http/https schemes even for WebSocket upgrades.
    val httpUrl = when {
      cfg.url.startsWith("wss://") -> "https://" + cfg.url.removePrefix("wss://")
      cfg.url.startsWith("ws://") -> "http://" + cfg.url.removePrefix("ws://")
      else -> return
    }
    val req = try {
      Request.Builder().url(httpUrl).build()
    } catch (_: IllegalArgumentException) {
      return
    }
    connecting = true
    val gen = ++generation
    var sockRef: WebSocket? = null
    sockRef = client.newWebSocket(req, object : WebSocketListener() {
      override fun onOpen(webSocket: WebSocket, response: Response) {
        handler.post {
          if (destroyed || gen != generation || ws != null) {
            webSocket.close(1000, "replaced")
            return@post
          }
          connecting = false
          pendingWs = null
          ws = webSocket
        }
      }

      override fun onMessage(webSocket: WebSocket, text: String) {
        if (gen != generation) return
        val obj = try { JSONObject(text) } catch (_: Exception) { return }
        when (obj.optString("t")) {
          "challenge" -> {
            val frame = JSONObject()
              .put("t", "watch")
              .put("pub", cfg.address)
              .put("token", cfg.token)
            webSocket.send(frame.toString())
          }
          "watch_ok" -> {
            handler.post {
              if (!destroyed && gen == generation && ws === webSocket) {
                backoffMs = MIN_BACKOFF_MS
                MigaService.markBackgroundRun(this@MigaWatchService)
                handler.removeCallbacks(pingRunnable)
                handler.postDelayed(pingRunnable, JSON_PING_MS)
              }
            }
          }
          "wake" -> {
            val id = obj.optString("id", "")
            val from = obj.optString("from", "")
            val ts = obj.optLong("ts", 0L)
            if (id.isEmpty()) return
            handler.post {
              if (!destroyed && gen == generation) {
                MigaService.markBackgroundRun(this@MigaWatchService)
                handleWake(id, from, ts)
              }
            }
          }
        }
      }

      override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(1000, null)
      }

      override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
        handler.post {
          if (gen == generation && (ws === webSocket || pendingWs === webSocket || sockRef === webSocket)) {
            connecting = false
            pendingWs = null
            ws = null
            handler.removeCallbacks(pingRunnable)
            scheduleReconnect()
          }
        }
      }

      override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        handler.post {
          if (gen == generation && (ws === webSocket || pendingWs === webSocket || sockRef === webSocket)) {
            connecting = false
            pendingWs = null
            ws = null
            handler.removeCallbacks(pingRunnable)
            scheduleReconnect()
          }
        }
      }
    })
    pendingWs = sockRef
  }

  private fun handleWake(id: String, from: String, ts: Long) {
    // The relay repeats waiting messages on every reconnect; what was announced once stays announced.
    if (ts <= watchPrefs().getLong("lastTs", 0L)) return
    if (isHandledOrNotified(id) || isQuiet(from)) return
    // The page normally takes the message itself and says so (markHandled). If it does not, say it here. After a minute
    // in the background the page is frozen and would miss it, so it is woken first: only the page knows whether the
    // message belongs to a muted group, and only it can show a name.
    if (uiState == UiState.BACKGROUND) sendBroadcast(Intent(ACTION_WAKE_PAGE).setPackage(packageName))
    val grace = when (uiState) {
      UiState.FOREGROUND -> FOREGROUND_GRACE_MS
      UiState.BACKGROUND -> BACKGROUND_GRACE_MS
      UiState.DESTROYED -> 0L
    }
    handler.postDelayed({
      if (!destroyed && !isHandledOrNotified(id)) postWakeNotification(id, from, ts)
    }, grace)
  }

  private fun postWakeNotification(id: String, from: String, ts: Long) {
    if (testOnly || loadWatchConfig() == null) return
    addCapped(notifiedIds, id)
    val last = watchPrefs().getLong("lastTs", 0L)
    if (ts > last) watchPrefs().edit().putLong("lastTs", ts).apply()
    val tag = if (from.isNotEmpty()) "chat-$from" else "wake"
    MigaService.postMessageNote(this, WAKE_TAG, WAKE_NOTE_ID, "MIGA", getString(R.string.miga_new_message), false, tag)
  }

  private data class WatchConfig(val url: String, val address: String, val token: String) {
    fun valid() = url.isNotBlank() && address.isNotBlank() && token.length >= 32
  }
  private enum class UiState { FOREGROUND, BACKGROUND, DESTROYED }

  // Everything below runs on the main thread. After a restart the app may still be open, so start with "background".
  private var uiState = UiState.BACKGROUND
  private val handledIds = LinkedHashSet<String>()
  private val notifiedIds = LinkedHashSet<String>()

  private fun isHandledOrNotified(id: String) = id in handledIds || id in notifiedIds

  // The page took the message: its own notification (with the name) replaces the generic one.
  private fun markHandled(id: String) {
    if (id.isEmpty()) return
    addCapped(handledIds, id)
    if (id in notifiedIds) NotificationManagerCompat.from(this).cancel(WAKE_TAG, WAKE_NOTE_ID)
  }

  private fun addCapped(set: LinkedHashSet<String>, id: String) {
    set.remove(id)
    set.add(id)
    while (set.size > MAX_IDS) set.remove(set.first())
  }

  private fun watchPrefs() = getSharedPreferences("miga_watch", Context.MODE_PRIVATE)

  // Muted and blocked people, comma separated. Public addresses only; wiped together with the watch settings.
  private fun isQuiet(from: String) = from.isNotEmpty() && from in (watchPrefs().getString("quiet", "") ?: "").split(',')

  private fun loadWatchConfig(): WatchConfig? {
    val p = watchPrefs()
    return WatchConfig(p.getString("url", "") ?: "", p.getString("address", "") ?: "", p.getString("token", "") ?: "")
      .takeIf { it.valid() }
  }

  companion object {
    const val ACTION_CONFIGURE = "com.vniverse77.miga.CONFIGURE_WATCH"
    const val ACTION_CLEAR = "com.vniverse77.miga.CLEAR_WATCH"
    const val ACTION_HANDLED = "com.vniverse77.miga.HANDLED"
    const val ACTION_WAKE_PAGE = "com.vniverse77.miga.WAKE_PAGE"
    const val ACTION_UI_FOREGROUND = "com.vniverse77.miga.UI_FOREGROUND"
    const val ACTION_UI_BACKGROUND = "com.vniverse77.miga.UI_BACKGROUND"
    const val ACTION_UI_DESTROYED = "com.vniverse77.miga.UI_DESTROYED"
    const val ACTION_TEST_NOTIFY = "com.vniverse77.miga.TEST_NOTIFY"
    const val EXTRA_URL = "url"
    const val EXTRA_ADDRESS = "address"
    const val EXTRA_TOKEN = "token"
    const val EXTRA_QUIET = "quiet"
    const val EXTRA_ID = "id"
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
    const val EXTRA_DELAY_MS = "delay_ms"

    private const val WAKE_NOTE_ID = 3
    private const val WAKE_TAG = "miga_wake"
    private const val TEST_NOTE_ID = 2
    private const val TEST_TAG = "miga_test"
    private const val MIN_BACKOFF_MS = 2_000L
    private const val MAX_BACKOFF_MS = 60_000L
    private const val JSON_PING_MS = 30_000L
    private const val BACKGROUND_GRACE_MS = 6_000L
    private const val FOREGROUND_GRACE_MS = 6_000L
    private const val MAX_IDS = 500
  }
}
