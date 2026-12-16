package com.vniverse77.miga

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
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

// Persistent background connection (no Google services, no third party): keeps a read-only
// WebSocket ("watch") to the relay using an opaque token when enabled. Private identity keys never
// leave the WebView; the watcher receives only wake triggers {t:"wake", from, id, ts} for
// non-silent envelopes and shows a generic private notification if the WebView is closed or did not
// handle the message within a short grace window.
class MigaService : Service() {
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

  private val pingRunnable = object : Runnable {
    override fun run() {
      val sock = ws ?: return
      sock.send("""{"t":"ping"}""")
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
        setUiState(UiState.FOREGROUND)
        NotificationManagerCompat.from(this).cancel(WAKE_TAG, WAKE_NOTE_ID)
      }
      ACTION_UI_BACKGROUND -> setUiState(UiState.BACKGROUND)
      ACTION_UI_DESTROYED -> setUiState(UiState.DESTROYED)
      ACTION_CONFIGURE_WATCH -> {
        val url = intent.getStringExtra(EXTRA_URL) ?: ""
        val addr = intent.getStringExtra(EXTRA_ADDRESS) ?: ""
        val tok = intent.getStringExtra(EXTRA_TOKEN) ?: ""
        val prev = loadWatchConfig(this)
        saveWatchConfig(this, url, addr, tok)
        if (prev?.url != url || prev.address != addr || prev.token != tok) {
          closeSocket()
        }
      }
      ACTION_CLEAR_WATCH -> {
        clearWatchConfig(this)
        closeSocket()
      }
    }

    ensureChannels(this)
    val open = PendingIntent.getActivity(
      this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    val note: Notification = NotificationCompat.Builder(this, CHANNEL_SERVICE)
      .setSmallIcon(R.drawable.ic_stat_miga)
      .setContentTitle(getString(R.string.miga_service_title))
      .setContentText(getString(R.string.miga_service_text))
      .setOngoing(true)
      .setShowWhen(false)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setContentIntent(open)
      .build()
    if (Build.VERSION.SDK_INT >= 34) {
      startForeground(SERVICE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
    } else {
      startForeground(SERVICE_ID, note)
    }
    if (lock == null) {
      lock = (getSystemService(Context.POWER_SERVICE) as PowerManager)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "miga:connection").apply { setReferenceCounted(false); acquire() }
    }
    ensureSocket()
    return START_STICKY
  }

  // Keeping the service running after task removal is the point of MIGA closed-app wakeups.
  override fun onTaskRemoved(rootIntent: Intent?) {
    setUiState(UiState.DESTROYED)
    ensureSocket()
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
    if (!getSharedPreferences("miga", Context.MODE_PRIVATE).getBoolean("bg", true)) return
    if (loadWatchConfig(this) == null) return
    handler.removeCallbacks(reconnectRunnable)
    handler.postDelayed(reconnectRunnable, backoffMs)
    backoffMs = minOf(backoffMs * 2, MAX_BACKOFF_MS)
  }

  private fun ensureSocket() {
    if (destroyed || ws != null || connecting) return
    if (!getSharedPreferences("miga", Context.MODE_PRIVATE).getBoolean("bg", true)) return
    val cfg = loadWatchConfig(this) ?: return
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
                handler.removeCallbacks(pingRunnable)
                handler.postDelayed(pingRunnable, JSON_PING_MS)
              }
            }
          }
          "wake" -> {
            val id = obj.optString("id", "")
            val from = obj.optString("from", "")
            if (id.isEmpty()) return
            handler.post {
              if (!destroyed && gen == generation) handleWake(id, from)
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

  private fun handleWake(id: String, from: String) {
    if (isHandledOrNotified(id) || isQuiet(this, from)) return
    when (uiState) {
      UiState.FOREGROUND -> return
      UiState.DESTROYED -> postWakeNotification(id, from)
      UiState.BACKGROUND -> {
        handler.postDelayed({
          if (!destroyed && uiState != UiState.FOREGROUND && !isHandledOrNotified(id)) {
            postWakeNotification(id, from)
          }
        }, BACKGROUND_GRACE_MS)
      }
    }
  }

  private fun postWakeNotification(id: String, from: String) {
    if (!markNotifiedIfFresh(id)) return
    if (!canNotify(this)) return
    val tag = if (from.isNotEmpty()) "chat-$from" else "wake"
    val openIntent = Intent(this, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra("miga_tag", tag)
    val open = PendingIntent.getActivity(
      this, WAKE_NOTE_ID, openIntent,
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    val note = NotificationCompat.Builder(this, CHANNEL_MESSAGES)
      .setSmallIcon(R.drawable.ic_stat_miga)
      .setContentTitle("MIGA")
      .setContentText(getString(R.string.miga_new_message))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setOnlyAlertOnce(false)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setContentIntent(open)
      .build()
    try {
      NotificationManagerCompat.from(this).notify(WAKE_TAG, WAKE_NOTE_ID, note)
    } catch (_: SecurityException) {
    }
  }

  data class WatchConfig(val url: String, val address: String, val token: String)
  enum class UiState { FOREGROUND, BACKGROUND, DESTROYED }

  companion object {
    const val CHANNEL_SERVICE = "miga_connection"
    const val CHANNEL_MESSAGES = "miga_messages"
    const val ACTION_CONFIGURE_WATCH = "com.vniverse77.miga.CONFIGURE_WATCH"
    const val ACTION_CLEAR_WATCH = "com.vniverse77.miga.CLEAR_WATCH"
    const val ACTION_UI_FOREGROUND = "com.vniverse77.miga.UI_FOREGROUND"
    const val ACTION_UI_BACKGROUND = "com.vniverse77.miga.UI_BACKGROUND"
    const val ACTION_UI_DESTROYED = "com.vniverse77.miga.UI_DESTROYED"
    const val EXTRA_URL = "url"
    const val EXTRA_ADDRESS = "address"
    const val EXTRA_TOKEN = "token"

    private const val SERVICE_ID = 1
    private const val WAKE_NOTE_ID = 3
    private const val WAKE_TAG = "miga_wake"
    private const val MIN_BACKOFF_MS = 2_000L
    private const val MAX_BACKOFF_MS = 60_000L
    private const val JSON_PING_MS = 30_000L
    private const val BACKGROUND_GRACE_MS = 2_500L
    private const val MAX_IDS = 500
    private const val WATCH_PREFS = "miga_watch"

    private val stateLock = Any()
    @Volatile var uiState: UiState = UiState.DESTROYED
      private set
    private val handledIds = LinkedHashSet<String>()
    private val notifiedIds = LinkedHashSet<String>()

    fun setUiState(state: UiState) {
      synchronized(stateLock) { uiState = state }
    }

    fun markHandled(id: String) {
      if (id.isEmpty()) return
      synchronized(stateLock) { addCapped(handledIds, id) }
    }

    private fun isHandledOrNotified(id: String): Boolean = synchronized(stateLock) {
      handledIds.contains(id) || notifiedIds.contains(id)
    }

    private fun markNotifiedIfFresh(id: String): Boolean = synchronized(stateLock) {
      if (handledIds.contains(id) || notifiedIds.contains(id)) return false
      addCapped(notifiedIds, id)
      true
    }

    private fun addCapped(set: LinkedHashSet<String>, id: String) {
      set.remove(id)
      set.add(id)
      while (set.size > MAX_IDS) {
        val it = set.iterator()
        if (it.hasNext()) {
          it.next()
          it.remove()
        }
      }
    }

    private fun watchPrefs(context: Context) = context.getSharedPreferences(WATCH_PREFS, Context.MODE_PRIVATE)

    fun saveWatchConfig(context: Context, url: String, address: String, token: String) {
      if (url.isBlank() || address.isBlank() || token.length < 32) return
      watchPrefs(context).edit()
        .putString("url", url)
        .putString("address", address)
        .putString("token", token)
        .apply()
    }

    // Muted and blocked people, comma separated. Public addresses only; wiped together with the watch settings.
    fun saveQuiet(context: Context, addresses: String) {
      watchPrefs(context).edit().putString("quiet", addresses).apply()
    }

    private fun isQuiet(context: Context, from: String): Boolean =
      from.isNotEmpty() && (watchPrefs(context).getString("quiet", "") ?: "").split(',').contains(from)

    fun clearWatchConfig(context: Context) {
      watchPrefs(context).edit().clear().apply()
    }

    fun loadWatchConfig(context: Context): WatchConfig? {
      val p = watchPrefs(context)
      val url = p.getString("url", null) ?: return null
      val address = p.getString("address", null) ?: return null
      val token = p.getString("token", null) ?: return null
      if (url.isBlank() || address.isBlank() || token.length < 32) return null
      return WatchConfig(url, address, token)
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
  }
}
