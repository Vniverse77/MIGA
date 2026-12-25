package com.vniverse77.miga

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.Manifest
import android.app.ActivityManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import android.net.Uri
import android.content.ContentValues
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.os.Bundle
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

// Edge to edge, but the web view sits INSIDE the system bars and above the soft keyboard. The page never has to
// guess insets (env(safe-area-inset-*) stays 0 here), and the keyboard resizes the page like in a browser.
class MainActivity : TauriActivity() {
  // Window background behind the bars: the top inset takes the header colour, everything below it the colour of the
  // screen's bottom edge, so the navigation bar area never shows as a band against the page.
  private class TwoTone : Drawable() {
    var top = Color.BLACK
    var bottom = Color.BLACK
    var topHeight = 0
    private val paint = Paint()
    override fun draw(c: Canvas) {
      val b = bounds
      paint.color = bottom
      c.drawRect(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), b.bottom.toFloat(), paint)
      paint.color = top
      c.drawRect(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), (b.top + topHeight).toFloat(), paint)
    }
    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(cf: ColorFilter?) {}
    @Deprecated("Required override")
    override fun getOpacity(): Int = PixelFormat.OPAQUE
  }
  private val backdrop = TwoTone()

  // Saving a file: the system "create document" screen lets the person pick where the file goes, so the
  // app needs no storage permission. Small files wait in memory; large files stream in chunks into a temp file
  // in app cache that is always deleted afterwards (also on cancel or error).
  private var pendingSave: ByteArray? = null
  private var pendingSaveFile: java.io.File? = null
  private var pendingSaveId: String? = null
  private val saveStagingLock = Any()
  private var stagingSaveFile: java.io.File? = null
  private var stagingSaveStream: java.io.FileOutputStream? = null
  private var stagingSaveId: String? = null
  private var stagingSaveBytes: Long = 0L
  private val writingSaveFiles = mutableSetOf<java.io.File>()
  private val maxSaveBytes: Long = 100L * 1024L * 1024L

  private fun dropSaveStaging() {
    synchronized(saveStagingLock) {
      try { stagingSaveStream?.close() } catch (_: Exception) {}
      stagingSaveStream = null
      try { stagingSaveFile?.delete() } catch (_: Exception) {}
      stagingSaveFile = null
      stagingSaveId = null
      stagingSaveBytes = 0L
    }
  }

  private fun dropPendingSaveFile() {
    val file = synchronized(saveStagingLock) {
      val f = pendingSaveFile
      pendingSaveFile = null
      f
    }
    try { file?.delete() } catch (_: Exception) {}
  }

  private fun deleteStaleSaveFiles(keepActive: Boolean) {
    try {
      cacheDir.listFiles()?.forEach { f ->
        if (!f.isFile || !f.name.startsWith("miga-save-") || !f.name.endsWith(".tmp")) return@forEach
        val active = if (keepActive) {
          synchronized(saveStagingLock) {
            f == stagingSaveFile || f == pendingSaveFile || f in writingSaveFiles
          }
        } else false
        if (!active) {
          try { f.delete() } catch (_: Exception) {}
        }
      }
    } catch (_: Exception) {}
  }

  private fun sweepSaveCache(keepActive: Boolean = true) {
    Thread { deleteStaleSaveFiles(keepActive) }.start()
  }

  private fun answerSave(result: String, saveId: String?) {
    val r = org.json.JSONObject.quote(result)
    val sid = org.json.JSONObject.quote(saveId ?: "")
    runOnUiThread {
      web?.evaluateJavascript("window.__migaSaved && window.__migaSaved($r, $sid)", null)
    }
  }

  private fun finishDocumentSave(uri: Uri?, ok: Boolean) {
    val saveId = pendingSaveId
    pendingSaveId = null
    val bytes = pendingSave
    pendingSave = null
    val file = synchronized(saveStagingLock) {
      val f = pendingSaveFile
      pendingSaveFile = null
      if (f != null && ok && uri != null) writingSaveFiles.add(f)
      f
    }
    if (!ok || uri == null) {
      try { file?.delete() } catch (_: Exception) {}
      answerSave("cancelled", saveId)
      return
    }
    Thread {
      val answer = try {
        if (bytes == null && file == null) throw java.io.IOException("no pending data")
        contentResolver.openOutputStream(uri, "wt")?.use { out ->
          if (file != null) {
            java.io.FileInputStream(file).use { input ->
              val buf = ByteArray(65536)
              while (true) {
                val n = input.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
              }
            }
          } else if (bytes != null) {
            out.write(bytes)
          }
          out.flush()
        } ?: throw java.io.IOException("no stream")
        "saved"
      } catch (e: Exception) {
        // The save screen already created the document; an empty file only misleads later.
        dropIfEmpty(uri)
        "error"
      } finally {
        try { file?.delete() } catch (_: Exception) {}
        if (file != null) synchronized(saveStagingLock) { writingSaveFiles.remove(file) }
      }
      answerSave(answer, saveId)
    }.start()
  }

  private val createDocument = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    finishDocumentSave(result.data?.data, result.resultCode == RESULT_OK)
  }

  // Automatic backup: the person picks the backup document once; the grant is persisted so the page can rewrite the same
  // document later without asking. The answer is JSON {"uri","name"} or "" when cancelled (window.__migaBackupPicked).
  private val pickBackup = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    val uri: Uri? = result.data?.data
    var json = ""
    if (result.resultCode == RESULT_OK && uri != null) {
      try {
        contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        var name = ""
        contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          if (c.moveToFirst()) name = c.getString(0) ?: ""
        }
        json = org.json.JSONObject().put("uri", uri.toString()).put("name", name).toString()
      } catch (e: Exception) {
        json = ""
      }
    }
    val quoted = org.json.JSONObject.quote(json)
    web?.evaluateJavascript("window.__migaBackupPicked && window.__migaBackupPicked($quoted)", null)
  }

  private val maxBackupBytes = 64 * 1024 * 1024
  private val externalStorageAuthority = "com.android.externalstorage.documents"
  private val maxFoundBackups = 50
  private val scanBatchSize = 250
  private val backupHeadBytes = 67
  @Volatile private var pendingFindReqId: String? = null
  @Volatile private var pendingFindGen: Long = 0L

  private fun currentFindGen(): Long = synchronized(findStateLock) {
    prefs().getLong("find_gen", 0L)
  }

  private fun nextFindGen(): Long = synchronized(findStateLock) {
    val next = prefs().getLong("find_gen", 0L) + 1L
    prefs().edit().putLong("find_gen", next).apply()
    next
  }

  private fun answerBackupFind(reqId: String?, json: String) {
    if (reqId == null) return
    val qId = org.json.JSONObject.quote(reqId)
    val qJson = org.json.JSONObject.quote(json)
    runOnUiThread {
      web?.evaluateJavascript("window.__migaBackupFound && window.__migaBackupFound($qId, $qJson)", null)
    }
  }

  private fun setPendingFind(gen: Long, outcome: String) {
    synchronized(findStateLock) {
      val cur = prefs().getLong("find_gen", 0L)
      val acked = prefs().getLong("acked_find_gen", 0L)
      if (gen <= 0L || gen != cur || gen <= acked) return
      prefs().edit().putString("pending_find_outcome", "$gen:$outcome").apply()
    }
  }

  private fun readPendingFind(): Pair<Long, String>? = synchronized(findStateLock) {
    val raw = prefs().getString("pending_find_outcome", null) ?: return null
    val idx = raw.indexOf(':')
    if (idx <= 0) return null
    val g = raw.substring(0, idx).toLongOrNull() ?: return null
    val status = raw.substring(idx + 1)
    if (status.isEmpty()) null else Pair(g, status)
  }

  private fun releaseTreeGrant(treeUri: Uri) {
    try {
      contentResolver.releasePersistableUriPermission(
        treeUri,
        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
    } catch (_: Exception) {
      // already gone
    }
    if (prefs().getString("backup_tree_uri", null) == treeUri.toString()) {
      prefs().edit().remove("backup_tree_uri").apply()
    }
  }

  /** Mirrors backup.ts parseHeader on the first 67 bytes (magic MIGA, v1, KIND_FILE=1, KDF_SCRYPT=1, valid KDF params). */
  private fun isBackupHeaderValid(head: ByteArray, len: Int): Boolean {
    if (len < backupHeadBytes) return false
    if (head[0].toInt() != 0x4d || head[1].toInt() != 0x49 || head[2].toInt() != 0x47 || head[3].toInt() != 0x41) return false
    if (head[4].toInt() != 1) return false
    if (head[5].toInt() != 1) return false
    if (head[7].toInt() != 1) return false
    val logN = head[8].toInt() and 0xff
    val r = head[9].toInt() and 0xff
    val p = head[10].toInt() and 0xff
    return logN in 12..18 && r in 1..16 && p in 1..4
  }

  private data class FoundCandidate(
    val docId: String,
    val name: String,
    val rawSize: Long,
    val mtime: Long,
    val flags: Int
  )

  private data class ValidFound(
    val name: String,
    val uri: String,
    val size: Long,
    val mtime: Long,
    val writable: Boolean,
    val headB64: String
  )

  private fun isNewer(mtime: Long, name: String, otherMtime: Long, otherName: String): Boolean {
    return if (mtime != otherMtime) mtime > otherMtime else name > otherName
  }

  /**
   * Lists direct `.miga` children of a persisted external-storage tree grant on a worker thread.
   * Scans the entire cursor in bounded batches, validates headers, and maintains the top 50 newest valid backups
   * so neither unsorted cursor order nor thousands of invalid files can hide the newest valid backup.
   */
  private fun listTreeBackups(treeUri: Uri, reqId: String?, releaseIfEmpty: Boolean, fromAsk: Boolean, gen: Long) {
    try {
      if (treeUri.authority != externalStorageAuthority || !DocumentsContract.isTreeUri(treeUri)) {
        if (fromAsk) setPendingFind(gen, "wrong_folder")
        answerBackupFind(reqId, org.json.JSONObject().put("status", "wrong_folder").put("gen", gen).put("files", org.json.JSONArray()).toString())
        return
      }
      val treeId = DocumentsContract.getTreeDocumentId(treeUri)
      val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"
      val folderLabel = if (treeId.startsWith("primary:")) treeId.removePrefix("primary:") else treeId
      val hasWrite = contentResolver.persistedUriPermissions.any { it.uri == treeUri && it.isWritePermission }
      val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, treeId)
      val projection = arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE,
        DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        DocumentsContract.Document.COLUMN_FLAGS
      )
      val bestValid = ArrayList<ValidFound>(maxFoundBackups + 1)
      val batch = ArrayList<FoundCandidate>(scanBatchSize)
      var sawEligible = false

      fun flushBatch() {
        if (batch.isEmpty()) return
        batch.sortWith(compareByDescending<FoundCandidate> { it.mtime }.thenByDescending { it.name })
        for (cand in batch) {
          if (bestValid.size >= maxFoundBackups) {
            val worst = bestValid.last()
            if (!isNewer(cand.mtime, cand.name, worst.mtime, worst.name)) break
          }
          val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, cand.docId)
          val headBuf = ByteArray(backupHeadBytes)
          var got = 0
          try {
            contentResolver.openInputStream(docUri)?.use { input ->
              while (got < headBuf.size) {
                val n = input.read(headBuf, got, headBuf.size - got)
                if (n <= 0) break
                got += n
              }
            }
          } catch (_: Exception) {
            got = 0
          }
          if (!isBackupHeaderValid(headBuf, got)) continue
          val headB64 = Base64.encodeToString(headBuf, 0, got, Base64.NO_WRAP)
          val writable = hasWrite && ((cand.flags and DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0)
          val size = if (cand.rawSize > 0L) cand.rawSize else got.toLong()
          bestValid.add(ValidFound(cand.name, docUri.toString(), size, cand.mtime, writable, headB64))
          bestValid.sortWith(compareByDescending<ValidFound> { it.mtime }.thenByDescending { it.name })
          if (bestValid.size > maxFoundBackups) bestValid.removeAt(bestValid.lastIndex)
        }
        batch.clear()
      }

      contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
        val iId = c.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
        val iName = c.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val iMime = c.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
        val iSize = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
        val iMod = c.getColumnIndex(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
        val iFlags = c.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
        while (c.moveToNext()) {
          val docId = if (iId >= 0 && !c.isNull(iId)) c.getString(iId) else continue
          val name = if (iName >= 0 && !c.isNull(iName)) c.getString(iName) else continue
          val mime = if (iMime >= 0 && !c.isNull(iMime)) c.getString(iMime) else ""
          if (mime == DocumentsContract.Document.MIME_TYPE_DIR) continue
          if (!docId.startsWith(prefix)) continue
          val seg = docId.substring(prefix.length)
          if (seg.isEmpty() || seg.contains('/') || seg.contains('\\') || seg == ".." || !seg.endsWith(".miga") || !name.endsWith(".miga")) continue
          val rawSize = if (iSize >= 0 && !c.isNull(iSize)) c.getLong(iSize) else 0L
          if (rawSize > maxBackupBytes) continue
          val mtime = if (iMod >= 0 && !c.isNull(iMod)) c.getLong(iMod) else 0L
          val flags = if (iFlags >= 0 && !c.isNull(iFlags)) c.getInt(iFlags) else 0
          val cleanMtime = if (mtime >= 0) mtime else 0L
          sawEligible = true
          if (bestValid.size >= maxFoundBackups) {
            val worst = bestValid.last()
            if (!isNewer(cleanMtime, name, worst.mtime, worst.name)) continue
          }
          batch.add(FoundCandidate(docId, name, rawSize, cleanMtime, flags))
          if (batch.size >= scanBatchSize) flushBatch()
        }
      }
      flushBatch()

      if (bestValid.isEmpty()) {
        if (releaseIfEmpty && !sawEligible) releaseTreeGrant(treeUri)
        if (fromAsk) setPendingFind(gen, "none")
        answerBackupFind(reqId, org.json.JSONObject().put("status", "none").put("gen", gen).put("files", org.json.JSONArray()).toString())
        return
      }
      if (fromAsk) setPendingFind(gen, "ok")
      val files = org.json.JSONArray()
      for (item in bestValid) {
        files.put(
          org.json.JSONObject()
            .put("name", item.name)
            .put("uri", item.uri)
            .put("size", item.size)
            .put("mtime", item.mtime)
            .put("writable", item.writable)
            .put("head", item.headB64)
        )
      }
      val out = org.json.JSONObject()
        .put("status", "ok")
        .put("gen", gen)
        .put("folder", folderLabel)
        .put("files", files)
        .toString()
      answerBackupFind(reqId, out)
    } catch (e: Exception) {
      android.util.Log.w("MIGA", "backup folder list failed", e)
      if (releaseIfEmpty) releaseTreeGrant(treeUri)
      val status = if (fromAsk) "none" else "no_grant"
      if (fromAsk) setPendingFind(gen, status)
      answerBackupFind(reqId, org.json.JSONObject().put("status", status).put("gen", gen).put("files", org.json.JSONArray()).toString())
    }
  }

  private val openBackupTree = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
    val reqId: String?
    val gen: Long
    synchronized(findStateLock) {
      reqId = pendingFindReqId
      gen = if (pendingFindGen > 0L) pendingFindGen else currentFindGen()
      pendingFindReqId = null
      pendingFindGen = 0L
    }
    val treeUri: Uri? = result.data?.data
    if (result.resultCode != RESULT_OK || treeUri == null) {
      setPendingFind(gen, "cancelled")
      answerBackupFind(reqId, org.json.JSONObject().put("status", "cancelled").put("gen", gen).put("files", org.json.JSONArray()).toString())
      return@registerForActivityResult
    }
    if (treeUri.authority != externalStorageAuthority || !DocumentsContract.isTreeUri(treeUri)) {
      setPendingFind(gen, "wrong_folder")
      answerBackupFind(reqId, org.json.JSONObject().put("status", "wrong_folder").put("gen", gen).put("files", org.json.JSONArray()).toString())
      return@registerForActivityResult
    }
    val hadGrant = contentResolver.persistedUriPermissions.any { it.uri == treeUri }
    val modeFlags = (result.data?.flags ?: 0) and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    val wantFlags = if (modeFlags != 0) modeFlags else (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
    val persisted = try {
      contentResolver.takePersistableUriPermission(treeUri, wantFlags)
      true
    } catch (_: SecurityException) {
      if ((wantFlags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0) {
        try {
          contentResolver.takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
          true
        } catch (_: Exception) {
          false
        }
      } else {
        false
      }
    } catch (_: Exception) {
      false
    }
    if (!persisted) {
      setPendingFind(gen, "wrong_folder")
      answerBackupFind(reqId, org.json.JSONObject().put("status", "wrong_folder").put("gen", gen).put("files", org.json.JSONArray()).toString())
      return@registerForActivityResult
    }
    // Persist the grant BEFORE listing or answering the page so app lock or an activity rebuild carries on via find(false).
    synchronized(findStateLock) {
      prefs().edit().putString("backup_tree_uri", treeUri.toString()).apply()
    }
    setPendingFind(gen, "listing")
    Thread { listTreeBackups(treeUri, reqId, releaseIfEmpty = !hadGrant, fromAsk = true, gen = gen) }.start()
  }

  // The MIGA folder (Android 10+): Documents/MIGA in shared storage, written through MediaStore. No storage permission and
  // no all-files access is needed, the files stay when the app is removed, and any file manager shows them. The device root
  // cannot be used without all-files access, so Documents/MIGA is the closest visible place. Files made there are this
  // app's own; their URIs are remembered here instead of a persisted grant.
  private val migaFolder = Environment.DIRECTORY_DOCUMENTS + "/MIGA"
  private fun ownBackups(): Set<String> = prefs().getStringSet("own_backups", emptySet()) ?: emptySet()
  private fun setOwn(uri: Uri, own: Boolean) {
    val next = ownBackups().toMutableSet()
    if (own) next.add(uri.toString()) else next.remove(uri.toString())
    prefs().edit().putStringSet("own_backups", next).apply()
  }

  /** Deletes a document that holds no bytes (a save that never got its content). Never touches a file with content. */
  private fun dropIfEmpty(uri: Uri) {
    try {
      var size = -1L
      contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst() && !c.isNull(0)) size = c.getLong(0)
      }
      if (size != 0L) return
      if (uri.authority == MediaStore.AUTHORITY) contentResolver.delete(uri, null, null)
      else DocumentsContract.deleteDocument(contentResolver, uri)
    } catch (e: Exception) {
      // not ours to delete, or already gone
    }
  }

  /** True when `uri` is a direct `.miga` child document of a persisted external-storage tree grant. */
  private fun isValidTreeBackupDoc(uri: Uri, write: Boolean): Boolean {
    if (uri.scheme != "content" || uri.authority != externalStorageAuthority) return false
    if (!DocumentsContract.isTreeUri(uri)) return false
    val treeId = try { DocumentsContract.getTreeDocumentId(uri) } catch (_: Exception) { return false }
    val docId = try { DocumentsContract.getDocumentId(uri) } catch (_: Exception) { return false }
    if (treeId.isEmpty() || docId.isEmpty()) return false
    val prefix = if (treeId.endsWith(":")) treeId else "$treeId/"
    if (!docId.startsWith(prefix)) return false
    val name = docId.substring(prefix.length)
    if (name.isEmpty() || name.contains('/') || name.contains('\\') || name == ".." || !name.endsWith(".miga")) return false
    val expectedTreeUri = DocumentsContract.buildTreeDocumentUri(externalStorageAuthority, treeId)
    return contentResolver.persistedUriPermissions.any {
      it.uri == expectedTreeUri && (if (write) it.isWritePermission else it.isReadPermission)
    }
  }

  /** Only `content:` documents with an own backup entry, an exact persisted non-tree grant, or a direct `.miga` child of a persisted tree grant. */
  private fun backupGrant(uri: Uri, write: Boolean): Boolean {
    if (uri.scheme != "content") return false
    if (uri.toString() in ownBackups()) return true
    if (!DocumentsContract.isTreeUri(uri) && contentResolver.persistedUriPermissions.any { it.uri == uri && (if (write) it.isWritePermission else it.isReadPermission) }) return true
    return isValidTreeBackupDoc(uri, write)
  }

  /** True while the grant for this document is still held and the document exists. */
  private fun backupUriOk(uri: Uri): Boolean {
    if (!backupGrant(uri, true)) return false
    return try {
      contentResolver.openFileDescriptor(uri, "r")?.use { true } ?: false
    } catch (e: Exception) {
      false
    }
  }


  // Notification permission (Android 13+): asked only when the page asks, from a click.
  private val askNotify = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
    val answer = if (granted) "granted" else "denied"
    // The service's own notification was suppressed while the permission was missing: post it again.
    if (granted) applyBackground()
    web?.evaluateJavascript("window.__migaPerm && window.__migaPerm('$answer')", null)
  }

  // One-tap invite (platform/mobile.ts): Android's WebView has no navigator.share, so the system ACTION_SEND chooser
  // is launched here. `shareBusy` drops a second tap until the chooser closes or the activity resumes after leaving.
  private val shareBusy = java.util.concurrent.atomic.AtomicBoolean(false)
  @Volatile private var shareLeft = false
  private val shareChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
    shareLeft = false
    if (shareBusy.compareAndSet(true, false)) {
      web?.evaluateJavascript("window.__migaShared && window.__migaShared('done')", null)
    }
  }

  private fun prefs() = getSharedPreferences("miga", Context.MODE_PRIVATE)

  private var privacyCover: android.view.View? = null
  private var awaitingResume = false

  private fun applyLockSecure() {
    val on = prefs().getBoolean("lock_on", false)
    val held = prefs().getBoolean("lock_held", false)
    if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!on)
    if (on && (held || !front || !hasWindowFocus())) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
  }

  private fun showPrivacyCover() {
    if (!prefs().getBoolean("lock_on", false) || privacyCover != null) return
    val cover = android.view.View(this)
    cover.setBackgroundColor(android.graphics.Color.BLACK)
    addContentView(
      cover,
      android.view.ViewGroup.LayoutParams(
        android.view.ViewGroup.LayoutParams.MATCH_PARENT,
        android.view.ViewGroup.LayoutParams.MATCH_PARENT
      )
    )
    privacyCover = cover
  }

  private fun hidePrivacyCover() {
    privacyCover?.let { (it.parent as? android.view.ViewGroup)?.removeView(it) }
    privacyCover = null
  }

  private fun protectOnLeave() {
    if (!prefs().getBoolean("lock_on", false)) return
    window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    showPrivacyCover()
  }

  private fun ensureBioKey() {
    if (Build.VERSION.SDK_INT < 24) throw IllegalStateException("bio")
    val ks = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val alias = "miga_lock_bio"
    if (!ks.containsAlias(alias)) {
      val gen = javax.crypto.KeyGenerator.getInstance(android.security.keystore.KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
      val spec = android.security.keystore.KeyGenParameterSpec.Builder(
        alias,
        android.security.keystore.KeyProperties.PURPOSE_ENCRYPT or android.security.keystore.KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(android.security.keystore.KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(android.security.keystore.KeyProperties.ENCRYPTION_PADDING_NONE)
        .setUserAuthenticationRequired(true)
        .apply {
          if (Build.VERSION.SDK_INT >= 24) setInvalidatedByBiometricEnrollment(true)
          if (Build.VERSION.SDK_INT >= 30) {
            setUserAuthenticationParameters(0, android.security.keystore.KeyProperties.AUTH_BIOMETRIC_STRONG)
          }
        }
        .build()
      gen.init(spec)
      gen.generateKey()
      prefs().edit().putString("lock_bio_mark", java.util.UUID.randomUUID().toString()).apply()
    } else {
      try {
        val key = ks.getKey(alias, null) as javax.crypto.SecretKey
        val cipher = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(javax.crypto.Cipher.ENCRYPT_MODE, key)
      } catch (_: android.security.keystore.KeyPermanentlyInvalidatedException) {
        ks.deleteEntry(alias)
        prefs().edit().putString("lock_bio_mark", "changed").apply()
        throw IllegalStateException("changed")
      } catch (_: android.security.keystore.UserNotAuthenticatedException) {
        // The key is still valid; the person has not authenticated in this call.
      }
    }
  }

  // "Background connection" setting (default on): the foreground service in MigaService.kt.
  private fun applyBackground() {
    val intent = Intent(this, MigaService::class.java)
    if (prefs().getBoolean("bg", true)) {
      try {
        ContextCompat.startForegroundService(this, intent)
      } catch (e: Exception) {
        // The system refused (for example no foreground start allowed right now); the app still works.
      }
    } else {
      stopService(intent)
      stopService(Intent(this, MigaWatchService::class.java))
    }
  }

  private var pendingTapTag: String? = null

  // A tap on a message notification: the page knows which chat the tag belongs to.
  private fun routeTap(intent: Intent?) {
    val tag = intent?.getStringExtra("miga_tag") ?: return
    intent.removeExtra("miga_tag")
    pendingTapTag = tag
    val w = web ?: return
    val quoted = org.json.JSONObject.quote(tag)
    w.evaluateJavascript("window.__migaTap && window.__migaTap($quoted)", null)
  }

  // App Links (the intent filter in apply.sh): a contact QR code read by the phone's camera, or a link tapped in another app.
  // Any app or web page can send such an intent, so only https + our exact host + /app/ passes and extras are not looked at.
  // The page takes the link when it is ready (consumePendingLink) and checks it again (web/src/lib/applink.ts).
  @Volatile private var pendingLink: String? = null

  private fun ownLink(uri: Uri?): String? {
    if (uri == null || !uri.isHierarchical) return null
    // The whole authority is compared: no user name, no port, no other host.
    if (!"https".equals(uri.scheme, true) || !LINK_HOST.equals(uri.encodedAuthority, true)) return null
    if (uri.encodedPath?.startsWith("/app/") != true || ".." in uri.pathSegments) return null
    return uri.toString().takeIf { it.length <= MAX_LINK }
  }

  private fun routeIntent(intent: Intent?) {
    if (intent?.action != Intent.ACTION_VIEW) return routeTap(intent)
    // Reopened from the list of recent apps: Android repeats the old intent, and that link was already handled.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
    pendingLink = ownLink(intent.data) ?: return
    web?.evaluateJavascript("window.__migaLink && window.__migaLink()", null)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    routeIntent(intent)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    MigaService.ensureChannels(this)
    sweepSaveCache(keepActive = true)
    ContextCompat.registerReceiver(
      this, wakePage, android.content.IntentFilter(MigaWatchService.ACTION_WAKE_PAGE), ContextCompat.RECEIVER_NOT_EXPORTED
    )
    if (savedInstanceState == null || intent?.action != Intent.ACTION_VIEW) routeIntent(intent)
    applyLockSecure()
    applyBackground()
    watchMicrophone(true)
    window.setBackgroundDrawable(backdrop)
    val content = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      backdrop.topHeight = bars.top
      backdrop.invalidateSelf()
      WindowInsetsCompat.CONSUMED
    }
  }

  // Chromium freezes a page 60 seconds after it was hidden: no timers, no network, the relay connection dies. When the
  // watcher hears of a message, the page is shown to Chromium (not to the user) for a moment, so that it connects, takes
  // the message and applies mute, block and the notification setting. `__migaBackground` tells the page that nobody is
  // looking: no read receipts, and notifications as usual (platform/front.ts).
  private var front = false
  private var pausedAt = 0L
  private val main = android.os.Handler(android.os.Looper.getMainLooper())
  private val sleepAgain = Runnable {
    if (!front) web?.let {
      it.onPause()
      it.dispatchWindowVisibilityChanged(android.view.View.GONE)
      pausedAt = android.os.SystemClock.elapsedRealtime()
    }
  }
  private val wakePage = object : android.content.BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val w = web ?: return
      if (front || android.os.SystemClock.elapsedRealtime() - pausedAt < PAGE_AWAKE_MS) return
      w.onResume()
      w.dispatchWindowVisibilityChanged(android.view.View.VISIBLE)
      main.removeCallbacks(sleepAgain)
      main.postDelayed(sleepAgain, PAGE_WAKE_MS)
    }
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (!hasFocus) protectOnLeave()
    else {
      applyLockSecure()
      if (front && !awaitingResume) hidePrivacyCover()
    }
  }

  override fun onUserLeaveHint() {
    protectOnLeave()
    super.onUserLeaveHint()
  }

  override fun onResume() {
    super.onResume()
    front = true
    awaitingResume = true
    if (prefs().getBoolean("lock_on", false)) {
      window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
      showPrivacyCover()
    } else {
      applyLockSecure()
    }
    main.removeCallbacks(sleepAgain)
    if (shareLeft) {
      shareLeft = false
      if (shareBusy.compareAndSet(true, false)) {
        web?.evaluateJavascript("window.__migaShared && window.__migaShared('done')", null)
      }
    }
    web?.evaluateJavascript("window.__migaBackground=false;document.dispatchEvent(new Event('visibilitychange'))", null)
    tellWatcher(MigaWatchService.ACTION_UI_FOREGROUND)
  }

  override fun onPause() {
    front = false
    awaitingResume = true
    protectOnLeave()
    if (prefs().getBoolean("lock_on", false)) {
      window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
    }
    if (shareBusy.get()) shareLeft = true
    pausedAt = android.os.SystemClock.elapsedRealtime()
    web?.evaluateJavascript("window.__migaBackground=true;dispatchEvent(new Event('miga-pause'))", null)
    tellWatcher(MigaWatchService.ACTION_UI_BACKGROUND)
    super.onPause()
  }

  // A phone call (ringing or running), or another app that gets the microphone: the page pauses its recording and what
  // plays (voice-recorder.svelte.ts). The page's own recording may switch the phone to "communication" mode, so that mode
  // says nothing here. Neither listener needs a permission, and nothing about the call is read.
  private val audio by lazy { getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager }
  private fun onAudioChange(silenced: Boolean) {
    val call = audio.mode == android.media.AudioManager.MODE_RINGTONE || audio.mode == android.media.AudioManager.MODE_IN_CALL
    if (call || silenced) web?.evaluateJavascript("dispatchEvent(new Event('miga-call'))", null)
  }
  private val recordings = object : android.media.AudioManager.AudioRecordingCallback() {
    override fun onRecordingConfigChanged(configs: MutableList<android.media.AudioRecordingConfiguration>) {
      onAudioChange(Build.VERSION.SDK_INT >= 29 && configs.any { it.isClientSilenced })
    }
  }
  private var modeListener: Any? = null
  private fun watchMicrophone(on: Boolean) {
    if (on) audio.registerAudioRecordingCallback(recordings, main) else audio.unregisterAudioRecordingCallback(recordings)
    if (Build.VERSION.SDK_INT < 31) return
    if (on) {
      val listener = android.media.AudioManager.OnModeChangedListener { onAudioChange(false) }
      modeListener = listener
      audio.addOnModeChangedListener(mainExecutor, listener)
    } else {
      (modeListener as? android.media.AudioManager.OnModeChangedListener)?.let { audio.removeOnModeChangedListener(it) }
    }
  }

  override fun onDestroy() {
    dropSaveStaging()
    dropPendingSaveFile()
    watchMicrophone(false)
    main.removeCallbacks(sleepAgain)
    unregisterReceiver(wakePage)
    tellWatcher(MigaWatchService.ACTION_UI_DESTROYED)
    super.onDestroy()
    // Another font or display size: Android rebuilds the activity, and the new one loads the page again in a web view of
    // its own. Nobody closes the old view, so its page would run on beside the new one, marked as "in the background",
    // and alert for the chat that is open on the screen.
    web?.destroy()
    web = null
  }

  // MigaWatchService lives in another process, so it is told everything by intent. The last settings are kept here to
  // hand them over again when "Background connection" is switched back on.
  @Volatile private var watchUrl = ""
  @Volatile private var watchAddress = ""
  @Volatile private var watchToken = ""
  @Volatile private var watchQuiet: String? = null

  private fun tellWatcher(action: String, id: String? = null) {
    if (!prefs().getBoolean("bg", true) && action != MigaWatchService.ACTION_CLEAR) return
    val intent = Intent(this, MigaWatchService::class.java).setAction(action)
    if (id != null) intent.putExtra(MigaWatchService.EXTRA_ID, id)
    if (action == MigaWatchService.ACTION_CONFIGURE) {
      intent.putExtra(MigaWatchService.EXTRA_URL, watchUrl)
        .putExtra(MigaWatchService.EXTRA_ADDRESS, watchAddress)
        .putExtra(MigaWatchService.EXTRA_TOKEN, watchToken)
        .putExtra(MigaWatchService.EXTRA_QUIET, watchQuiet)
    }
    try {
      startService(intent)
    } catch (_: Exception) {
      // Not allowed from the background on this device right now; the next opening of the app says it again.
    }
  }

  // Back is handled by the page first: it steps back inside the app and answers false only on the list.
  override val handleBackNavigation: Boolean = false
  private var web: WebView? = null
  private var backCallback: OnBackPressedCallback? = null
  private var canGoBack = true

  override fun onWebViewCreate(webView: WebView) {
    web = webView
    webView.addJavascriptInterface(Chrome(), "MigaNative")
    backCallback = object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("(function(){return !!(window.__migaBack && window.__migaBack());})()") { handled ->
          if (handled != "true") {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
            isEnabled = canGoBack
          }
        }
      }
    }
    onBackPressedDispatcher.addCallback(this, backCallback!!)
  }

  // Called by the page (platform/mobile.ts): whenever the app theme changes, the screen changes and a layer opens or closes.
  inner class Chrome {
    // ── Notifications and the background connection (platform/mobile.ts) ──
    @JavascriptInterface
    fun notifyPermission(): String {
      if (MigaService.canNotify(this@MainActivity)) return "granted"
      val asked = prefs().getBoolean("asked_notify", false)
      return if (Build.VERSION.SDK_INT >= 33 && !asked) "default" else "denied"
    }

    @JavascriptInterface
    fun requestNotifyPermission() {
      runOnUiThread {
        prefs().edit().putBoolean("asked_notify", true).apply()
        if (Build.VERSION.SDK_INT >= 33) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
        else web?.evaluateJavascript("window.__migaPerm && window.__migaPerm('${if (MigaService.canNotify(this@MainActivity)) "granted" else "denied"}')", null)
      }
    }

    // One notification per tag (the tag is "chat-<address>"): a new one replaces the old. Tapping it opens the app
    // and the page opens that chat.
    @JavascriptInterface
    fun notify(tag: String, title: String, body: String) = post(tag, title, body, false)

    // Only the text of a notification changed (more photos of the same album): no sound, vibration or pop-up.
    @JavascriptInterface
    fun notifyQuiet(tag: String, title: String, body: String) = post(tag, title, body, true)

    private fun post(tag: String, title: String, body: String, quiet: Boolean) {
      val locked = prefs().getBoolean("lock_on", false)
      val shownTitle = if (locked) "MIGA" else title
      val shownBody = if (locked) getString(R.string.miga_new_message) else body
      MigaService.postMessageNote(this@MainActivity, tag, 2, shownTitle, shownBody, quiet, tag)
    }

    @JavascriptInterface
    fun setLockScreen(on: Boolean, locked: Boolean) {
      prefs().edit().putBoolean("lock_on", on).putBoolean("lock_held", locked).apply()
      runOnUiThread {
        applyLockSecure()
        awaitingResume = false
        hidePrivacyCover()
      }
    }

    @JavascriptInterface
    fun lockElapsed(): Long = android.os.SystemClock.elapsedRealtime()

    @JavascriptInterface
    fun lockNativeOn(): Boolean = prefs().getBoolean("lock_on", false)

    @JavascriptInterface
    fun setLockLang(lang: String) {
      prefs().edit().putString("lock_lang", lang.take(8)).apply()
    }

    private fun lockStr(id: Int): String {
      val lang = prefs().getString("lock_lang", "en") ?: "en"
      val conf = android.content.res.Configuration(resources.configuration)
      conf.setLocale(java.util.Locale.forLanguageTag(if (lang == "tk") "tk" else if (lang == "tr") "tr" else "en"))
      return createConfigurationContext(conf).getString(id)
    }

    @JavascriptInterface
    fun clearLockNative() {
      prefs().edit().remove("lock_on").remove("lock_held").remove("lock_bio_mark").apply()
      try {
        val ks = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (ks.containsAlias("miga_lock_bio")) ks.deleteEntry("miga_lock_bio")
      } catch (_: Exception) {
      }
      runOnUiThread { applyLockSecure() }
    }

    @JavascriptInterface
    fun lockBioAvailable(): Boolean {
      if (Build.VERSION.SDK_INT < 30) return false
      val mgr = getSystemService(android.hardware.biometrics.BiometricManager::class.java) ?: return false
      return mgr.canAuthenticate(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG) ==
        android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS
    }

    @JavascriptInterface
    fun lockBioMark(): String {
      return try {
        ensureBioKey()
        prefs().getString("lock_bio_mark", "") ?: ""
      } catch (_: Exception) {
        "changed"
      }
    }

    @JavascriptInterface
    fun askLockBio() {
      runOnUiThread {
        if (Build.VERSION.SDK_INT < 30 || !lockBioAvailable()) {
          web?.evaluateJavascript("window.__migaBio && window.__migaBio(false)", null)
          return@runOnUiThread
        }
        val cipher = try {
          ensureBioKey()
          val ks = java.security.KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
          val key = ks.getKey("miga_lock_bio", null) as javax.crypto.SecretKey
          javax.crypto.Cipher.getInstance("AES/GCM/NoPadding").apply {
            try {
              init(javax.crypto.Cipher.ENCRYPT_MODE, key)
            } catch (_: android.security.keystore.UserNotAuthenticatedException) {
              // Expected: the prompt authorises this cipher.
            }
          }
        } catch (_: Exception) {
          web?.evaluateJavascript("window.__migaBio && window.__migaBio(false)", null)
          return@runOnUiThread
        }
        val prompt = android.hardware.biometrics.BiometricPrompt.Builder(this@MainActivity)
          .setTitle(lockStr(R.string.miga_lock_bio_title))
          .setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG)
          .setNegativeButton(lockStr(R.string.miga_lock_bio_code), mainExecutor) { _, _ ->
            web?.evaluateJavascript("window.__migaBio && window.__migaBio(false)", null)
          }
          .build()
        prompt.authenticate(
          android.hardware.biometrics.BiometricPrompt.CryptoObject(cipher),
          android.os.CancellationSignal(),
          mainExecutor,
          object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult?) {
              val ok = try {
                result?.cryptoObject?.cipher?.doFinal(byteArrayOf(1, 2, 3, 4)) != null
              } catch (_: Exception) {
                false
              }
              web?.evaluateJavascript("window.__migaBio && window.__migaBio($ok)", null)
            }
            override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
              web?.evaluateJavascript("window.__migaBio && window.__migaBio(false)", null)
            }
          }
        )
      }
    }

    // Real system notification and background diagnostics for Settings > Notifications > Check notifications.
    @JavascriptInterface
    fun notifyDiagnostics(): String {
      MigaService.ensureChannels(this@MainActivity)
      val canNotify = MigaService.canNotify(this@MainActivity)
      val asked = prefs().getBoolean("asked_notify", false)
      val permGranted = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
      val rationale = Build.VERSION.SDK_INT >= 33 &&
        ActivityCompat.shouldShowRequestPermissionRationale(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS)
      val permission = when {
        canNotify -> "granted"
        Build.VERSION.SDK_INT >= 33 && !asked && !permGranted -> "default"
        else -> "denied"
      }
      val canAsk = !canNotify && Build.VERSION.SDK_INT >= 33 && !permGranted && (!asked || rationale)

      val channel = if (Build.VERSION.SDK_INT < 26) {
        "unsupported"
      } else {
        val nm = getSystemService(NotificationManager::class.java)
        val ch = nm?.getNotificationChannel(MigaService.CHANNEL_MESSAGES)
        when {
          ch == null || ch.importance == NotificationManager.IMPORTANCE_NONE -> "off"
          ch.importance <= NotificationManager.IMPORTANCE_LOW -> "silent"
          ch.sound == null && !ch.shouldVibrate() -> "silent"
          else -> "ok"
        }
      }

      val bg = if (prefs().getBoolean("bg", true)) "on" else "off"

      val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
      val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      val ignoring = pm?.isIgnoringBatteryOptimizations(packageName) == true
      val bgRestricted = Build.VERSION.SDK_INT >= 28 && am?.isBackgroundRestricted == true
      val battery = when {
        bgRestricted -> "restricted"
        ignoring -> "unrestricted"
        else -> "optimized"
      }

      val backgroundData = if (Build.VERSION.SDK_INT < 24) {
        "unknown"
      } else {
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        when (cm?.restrictBackgroundStatus) {
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_ENABLED -> "restricted"
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_DISABLED,
          ConnectivityManager.RESTRICT_BACKGROUND_STATUS_WHITELISTED -> "ok"
          else -> "unknown"
        }
      }

      val lastRun = MigaService.lastBackgroundRun(this@MainActivity)
      return org.json.JSONObject()
        .put("permission", permission)
        .put("canAsk", canAsk)
        .put("channel", channel)
        .put("background", bg)
        .put("battery", battery)
        .put("backgroundData", backgroundData)
        .put("lastBackgroundRun", if (lastRun > 0L) lastRun else org.json.JSONObject.NULL)
        .put("manufacturer", Build.MANUFACTURER ?: "")
        .put("phone", true)
        .toString()
    }

    private fun appDetailsIntent(): Intent =
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))

    private fun appNotifyIntent(): Intent =
      if (Build.VERSION.SDK_INT >= 26) {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
      } else {
        appDetailsIntent()
      }

    // Tries exact system or vendor pages in order, always falling back to app details and never throwing on a missing page.
    private fun tryStart(vararg intents: Intent): Boolean {
      for (i in intents) {
        try {
          startActivity(i)
          return true
        } catch (_: Throwable) {
        }
      }
      return false
    }

    // Opens the right settings page for each diagnostic or brand step. Uses no restricted permissions.
    @JavascriptInterface
    fun openNotifySetting(target: String): Boolean {
      val opened = java.util.concurrent.atomic.AtomicBoolean(false)
      val done = java.util.concurrent.CountDownLatch(1)
      runOnUiThread {
        try {
          val ok = when (target) {
            "permission" -> tryStart(appNotifyIntent(), appDetailsIntent())
            "channel" -> {
              if (Build.VERSION.SDK_INT >= 26) {
                val ch = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                  .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                  .putExtra(Settings.EXTRA_CHANNEL_ID, MigaService.CHANNEL_MESSAGES)
                tryStart(ch, appNotifyIntent(), appDetailsIntent())
              } else {
                tryStart(appNotifyIntent(), appDetailsIntent())
              }
            }
            "battery" -> tryStart(appDetailsIntent(), Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            "background_data" -> {
              if (Build.VERSION.SDK_INT >= 24) {
                tryStart(
                  Intent(Settings.ACTION_IGNORE_BACKGROUND_DATA_RESTRICTIONS_SETTINGS, Uri.parse("package:$packageName")),
                  appDetailsIntent()
                )
              } else {
                tryStart(appDetailsIntent())
              }
            }
            "samsung_sleeping" -> tryStart(
              Intent().setComponent(ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity")),
              Intent().setComponent(ComponentName("com.samsung.android.sm_cn", "com.samsung.android.sm.battery.ui.BatteryActivity")),
              appDetailsIntent()
            )
            "xiaomi_autostart" -> tryStart(
              Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
              appDetailsIntent()
            )
            "xiaomi_battery" -> tryStart(
              Intent().setComponent(ComponentName("com.miui.powerkeeper", "com.miui.powerkeeper.ui.HiddenAppsConfigActivity"))
                .putExtra("package_name", packageName)
                .putExtra("package_label", getString(R.string.app_name)),
              appDetailsIntent()
            )
            else -> tryStart(appDetailsIntent())
          }
          opened.set(ok)
        } finally {
          done.countDown()
        }
      }
      try {
        done.await(2, java.util.concurrent.TimeUnit.SECONDS)
      } catch (_: InterruptedException) {
      }
      return opened.get()
    }

    // Schedules the 15-second delayed test notification in :watch so it still fires if the screen is locked or MIGA is closed.
    @JavascriptInterface
    fun scheduleTestNotify(title: String, body: String, delayMs: Int): Boolean {
      val intent = Intent(this@MainActivity, MigaWatchService::class.java)
        .setAction(MigaWatchService.ACTION_TEST_NOTIFY)
        .putExtra(MigaWatchService.EXTRA_TITLE, title.take(120))
        .putExtra(MigaWatchService.EXTRA_BODY, body.take(240))
        .putExtra(MigaWatchService.EXTRA_DELAY_MS, delayMs.toLong().coerceIn(1_000L, 60_000L))
      return try {
        ContextCompat.startForegroundService(this@MainActivity, intent)
        true
      } catch (_: Exception) {
        false
      }
    }

    @JavascriptInterface
    fun cancel(tag: String) {
      NotificationManagerCompat.from(this@MainActivity).cancel(tag, 2)
    }

    @JavascriptInterface
    fun getBackground(): Boolean = prefs().getBoolean("bg", true)

    @JavascriptInterface
    fun setBackground(on: Boolean) {
      prefs().edit().putBoolean("bg", on).apply()
      runOnUiThread { applyBackground() }
      if (on) tellWatcher(MigaWatchService.ACTION_CONFIGURE)
    }

    // Optional: opens MIGA's page in the system settings, where the person can set Battery to "Unrestricted" so Doze does
    // not stop the connection. No permission: Play restricts REQUEST_IGNORE_BATTERY_OPTIMIZATIONS (the direct dialog).
    @JavascriptInterface
    fun batteryExemption() {
      runOnUiThread {
        try {
          val power = getSystemService(Context.POWER_SERVICE) as PowerManager
          if (!power.isIgnoringBatteryOptimizations(packageName)) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
          }
        } catch (e: Exception) {
          startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
      }
    }

    // platform.openExternal: hands an https, http or mailto link to the system (browser or mail app). window.open
    // is not reliable in this WebView. Only those three schemes are accepted; returns false when nothing could open it.
    @JavascriptInterface
    fun openExternal(url: String): Boolean {
      val uri = try { Uri.parse(url).normalizeScheme() } catch (e: Exception) { return false }
      if (uri.scheme != "https" && uri.scheme != "http" && uri.scheme != "mailto") return false
      runOnUiThread {
        try {
          startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (e: Exception) {
          // no app can open it: the page shows the address to copy
        }
      }
      return true
    }

    // platform.shareText: opens the native ACTION_SEND chooser with plain text. Returns "started", "busy" or "error".
    @JavascriptInterface
    fun shareText(text: String): String {
      if (text.isEmpty() || text.length > 4096) return "error"
      if (!shareBusy.compareAndSet(false, true)) return "busy"
      shareLeft = false
      runOnUiThread {
        try {
          val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
          }
          shareChooser.launch(Intent.createChooser(send, null))
        } catch (e: Exception) {
          shareLeft = false
          shareBusy.set(false)
          web?.evaluateJavascript("window.__migaShared && window.__migaShared('error')", null)
        }
      }
      return "started"
    }

    // platform.appSettings: this app's page in the system settings, where a refused permission can be given.
    @JavascriptInterface
    fun appSettings() {
      runOnUiThread {
        try {
          startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
          // no such page on this device: the text in the app says where to look
        }
      }
    }

    // A light tick for a long-press (platform.haptic). View haptics need no permission, unlike the Vibration API.
    @JavascriptInterface
    fun haptic() {
      runOnUiThread { window.decorView.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK) }
    }

    // platform.saveFile: base64 bytes of a file; the answer comes back through window.__migaSaved.
    @JavascriptInterface
    fun saveFile(name: String, base64: String, mime: String, saveId: String) {
      runOnUiThread {
        val replaced = pendingSaveId
        pendingSaveId = null
        if (replaced != null && replaced != saveId) answerSave("error", replaced)
        try {
          dropPendingSaveFile()
          pendingSave = Base64.decode(base64, Base64.DEFAULT)
          pendingSaveId = saveId
          val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
          }
          createDocument.launch(intent)
        } catch (e: Exception) {
          pendingSave = null
          pendingSaveId = null
          answerSave("error", saveId)
        }
      }
    }

    // Chunked save into app cache temp file for large files (25 MB+); temp file is always deleted after save, cancel or error.
    @JavascriptInterface
    fun saveStart(): String {
      return synchronized(saveStagingLock) {
        dropSaveStaging()
        try {
          val file = java.io.File.createTempFile("miga-save-", ".tmp", cacheDir)
          stagingSaveFile = file
          stagingSaveStream = java.io.FileOutputStream(file)
          val id = java.util.UUID.randomUUID().toString()
          stagingSaveId = id
          stagingSaveBytes = 0L
          id
        } catch (e: Exception) {
          dropSaveStaging()
          ""
        }
      }
    }

    @JavascriptInterface
    fun saveChunk(id: String, base64: String): Boolean {
      return synchronized(saveStagingLock) {
        val stream = stagingSaveStream
        if (id.isEmpty() || id != stagingSaveId || stream == null) return false
        try {
          val bytes = Base64.decode(base64, Base64.DEFAULT)
          if (stagingSaveBytes + bytes.size > maxSaveBytes) {
            dropSaveStaging()
            return false
          }
          stream.write(bytes)
          stagingSaveBytes += bytes.size
          true
        } catch (e: Exception) {
          dropSaveStaging()
          false
        }
      }
    }

    @JavascriptInterface
    fun saveAbort(id: String) {
      synchronized(saveStagingLock) {
        if (id.isEmpty() || id == stagingSaveId) dropSaveStaging()
      }
    }

    @JavascriptInterface
    fun clearSaveCache() {
      dropSaveStaging()
      dropPendingSaveFile()
      deleteStaleSaveFiles(keepActive = false)
    }

    @JavascriptInterface
    fun saveCommit(id: String, name: String, mime: String, saveId: String) {
      var prevPending: java.io.File? = null
      val staged: java.io.File? = synchronized(saveStagingLock) {
        if (id.isEmpty() || id != stagingSaveId) return@synchronized null
        try {
          stagingSaveStream?.flush()
          stagingSaveStream?.close()
        } catch (_: Exception) {
          dropSaveStaging()
          return@synchronized null
        }
        val f = stagingSaveFile
        stagingSaveStream = null
        stagingSaveFile = null
        stagingSaveId = null
        stagingSaveBytes = 0L
        prevPending = pendingSaveFile
        pendingSaveFile = f
        f
      }
      try { prevPending?.delete() } catch (_: Exception) {}
      runOnUiThread {
        val replaced = pendingSaveId
        pendingSaveId = null
        if (replaced != null && replaced != saveId) answerSave("error", replaced)
        if (staged == null || !staged.exists()) {
          dropPendingSaveFile()
          answerSave("error", saveId)
          return@runOnUiThread
        }
        try {
          pendingSave = null
          pendingSaveId = saveId
          val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, name)
          }
          createDocument.launch(intent)
        } catch (e: Exception) {
          pendingSaveId = null
          dropPendingSaveFile()
          try { staged.delete() } catch (_: Exception) {}
          answerSave("error", saveId)
        }
      }
    }

    // Automatic backup (docs/BACKUP.md). pickBackupFile: system "create document" screen, answer via window.__migaBackupPicked.
    @JavascriptInterface
    fun pickBackupFile(name: String) {
      runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "application/octet-stream"
            putExtra(Intent.EXTRA_TITLE, name)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
          }
          pickBackup.launch(intent)
        } catch (e: Exception) {
          web?.evaluateJavascript("window.__migaBackupPicked && window.__migaBackupPicked('')", null)
        }
      }
    }

    // Replaces the picked document with the bytes ("wt" truncates, so a write cut short leaves a damaged file; the page notices
    // by reading it back, see docs/BACKUP.md). Returns "ok", "lost" (grant revoked or document gone) or "io".
    // JavascriptInterface methods run on a background thread, so the write does not block the UI.
    @JavascriptInterface
    fun writeBackup(uri: String, base64: String): String {
      return try {
        val u = Uri.parse(uri)
        if (!backupUriOk(u)) return "lost"
        // 64 MiB of file is 86 million base64 characters; anything longer is not a backup.
        if (base64.length > maxBackupBytes / 3 * 4 + 8) return "io"
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        contentResolver.openOutputStream(u, "wt")?.use { it.write(bytes); it.flush() } ?: return "lost"
        "ok"
      } catch (e: SecurityException) {
        android.util.Log.w("MIGA", "backup write: no access", e)
        "lost"
      } catch (e: java.io.FileNotFoundException) {
        android.util.Log.w("MIGA", "backup write: document gone", e)
        "lost"
      } catch (e: Exception) {
        android.util.Log.w("MIGA", "backup write failed", e)
        "io"
      }
    }

    // The document as stored (base64), or "" when it cannot be read, is over 64 MiB, or has no persisted read grant for exactly
    // this content: URI. The page opens it again to verify the write (after each write and at every start).
    @JavascriptInterface
    fun readBackup(uri: String): String {
      return try {
        val u = Uri.parse(uri)
        if (!backupGrant(u, false)) return ""
        val out = java.io.ByteArrayOutputStream()
        contentResolver.openInputStream(u)?.use { input ->
          val chunk = ByteArray(65536)
          while (true) {
            val n = input.read(chunk)
            if (n < 0) break
            if (out.size() + n > maxBackupBytes) return ""
            out.write(chunk, 0, n)
          }
        } ?: return ""
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      } catch (e: Exception) {
        ""
      }
    }

    @JavascriptInterface
    fun checkBackup(uri: String): String = if (backupUriOk(Uri.parse(uri))) "ok" else "lost"

    // The MIGA folder as shown to the person ("Documents/MIGA"), or "" where it is not available (Android 9 and older:
    // the system save screen is used there, as before).
    @JavascriptInterface
    fun backupFolder(): String = if (Build.VERSION.SDK_INT >= 29) migaFolder else ""

    // Creates the backup file in the MIGA folder together with its first content, in one call: the file never exists
    // empty, so a save cut short cannot leave something that looks like a backup. Answer: JSON {"uri","name"} or "" when
    // it cannot be made (nothing is left behind then). A name already taken gets a number from the system.
    @JavascriptInterface
    fun writeNewInBackupFolder(name: String, base64: String): String {
      if (Build.VERSION.SDK_INT < 29) return ""
      if (base64.length > maxBackupBytes / 3 * 4 + 8) return ""
      var uri: Uri? = null
      return try {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val values = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, name)
          put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream")
          put(MediaStore.MediaColumns.RELATIVE_PATH, migaFolder)
        }
        uri = contentResolver.insert(MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values) ?: return ""
        contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes); it.flush() } ?: throw java.io.IOException("no stream")
        setOwn(uri, true)
        var shown = name
        contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          if (c.moveToFirst()) shown = c.getString(0) ?: name
        }
        org.json.JSONObject().put("uri", uri.toString()).put("name", "$migaFolder/$shown").toString()
      } catch (e: Exception) {
        android.util.Log.w("MIGA", "backup folder: cannot write the file", e)
        uri?.let { u -> try { contentResolver.delete(u, null, null) } catch (_: Exception) {} }
        ""
      }
    }

    // True while a folder picker flow or its unacknowledged outcome waits to resume RestoreDialog (no credentials stored).
    @JavascriptInterface
    fun consumePendingRestore(): Boolean = synchronized(findStateLock) {
      prefs().getBoolean("restore_pending", false) || prefs().getString("pending_find_outcome", null) != null
    }

    // Called by a live RestoreDialog after it has handled a result (with `gen`) or closed (`gen == 0`).
    // Retires the acknowledged/dismissed generation in prefs so a late worker can never republish it.
    @JavascriptInterface
    fun clearPendingRestore(gen: Long) {
      synchronized(findStateLock) {
        val cur = prefs().getLong("find_gen", 0L)
        val prevAck = prefs().getLong("acked_find_gen", 0L)
        if (gen == 0L) {
          if (pendingFindReqId == null) {
            prefs().edit().putLong("acked_find_gen", maxOf(prevAck, cur)).remove("restore_pending").remove("pending_find_outcome").apply()
          }
          return
        }
        if (gen == cur && pendingFindReqId == null) {
          prefs().edit().putLong("acked_find_gen", maxOf(prevAck, gen)).remove("restore_pending").remove("pending_find_outcome").apply()
        }
      }
    }

    // Finds .miga backup files in a folder on Android 10+. ask=false uses a pending outcome (kept until acknowledged) or persisted tree grant; ask=true opens the folder picker.
    @JavascriptInterface
    fun findBackupFiles(ask: Boolean, reqId: String) {
      if (Build.VERSION.SDK_INT < 29) {
        answerBackupFind(reqId, """{"status":"no_grant","gen":0,"files":[]}""")
        return
      }
      if (!ask) {
        val pending = readPendingFind()
        if (pending != null) {
          val (pGen, pStatus) = pending
          if (pStatus == "cancelled" || pStatus == "wrong_folder" || pStatus == "none") {
            answerBackupFind(reqId, org.json.JSONObject().put("status", pStatus).put("gen", pGen).put("files", org.json.JSONArray()).toString())
            return
          }
        }
        val persistedTrees = contentResolver.persistedUriPermissions.filter {
          it.isReadPermission && it.uri.authority == externalStorageAuthority && DocumentsContract.isTreeUri(it.uri)
        }
        val saved = prefs().getString("backup_tree_uri", null)
        val treeUri = persistedTrees.firstOrNull { it.uri.toString() == saved }?.uri ?: persistedTrees.firstOrNull()?.uri
        val pGen = pending?.first ?: 0L
        if (treeUri == null) {
          answerBackupFind(reqId, org.json.JSONObject().put("status", "no_grant").put("gen", pGen).put("files", org.json.JSONArray()).toString())
          return
        }
        Thread { listTreeBackups(treeUri, reqId, releaseIfEmpty = false, fromAsk = false, gen = pGen) }.start()
        return
      }
      runOnUiThread {
        val gen: Long
        synchronized(findStateLock) {
          if (pendingFindReqId != null) {
            // Reject an overlapping picker launch without clobbering the active one.
            answerBackupFind(reqId, """{"status":"cancelled","gen":0,"files":[]}""")
            return@runOnUiThread
          }
          gen = nextFindGen()
          pendingFindReqId = reqId
          pendingFindGen = gen
          prefs().edit().putBoolean("restore_pending", true).remove("pending_find_outcome").apply()
        }
        try {
          val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
              Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            )
            if (Build.VERSION.SDK_INT >= 26) {
              putExtra(
                DocumentsContract.EXTRA_INITIAL_URI,
                DocumentsContract.buildDocumentUri(externalStorageAuthority, "primary:$migaFolder")
              )
            }
          }
          openBackupTree.launch(intent)
        } catch (e: Exception) {
          synchronized(findStateLock) {
            if (pendingFindReqId == reqId) {
              pendingFindReqId = null
              pendingFindGen = 0L
              prefs().edit().remove("restore_pending").apply()
            }
          }
          answerBackupFind(reqId, org.json.JSONObject().put("status", "cancelled").put("gen", gen).put("files", org.json.JSONArray()).toString())
        }
      }
    }

    // Gives the grant back (another place was chosen, or the person turned automatic backup off).
    @JavascriptInterface
    fun forgetBackup(uri: String) {
      val u = Uri.parse(uri)
      if (DocumentsContract.isTreeUri(u)) {
        // Tree document found in a folder: release the tree grant and never delete a found file.
        try {
          val treeId = DocumentsContract.getTreeDocumentId(u)
          val treeUri = DocumentsContract.buildTreeDocumentUri(u.authority, treeId)
          releaseTreeGrant(treeUri)
        } catch (_: Exception) {
          // already gone
        }
        return
      }
      // A place that never got a complete backup (setup failed or was cut short) is removed instead of left empty.
      dropIfEmpty(u)
      if (uri in ownBackups()) setOwn(u, false)
      try {
        contentResolver.releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      } catch (e: Exception) {
        // already gone
      }
    }

    // Decodes a picture the web view cannot read (HEIC/HEIF, very large photos) with the system decoder.
    // In: base64 file bytes and the longest edge allowed. Out: base64 JPEG (quality 90, rotation applied, no metadata),
    // or "" when the system cannot read it either. The page calls this only after its own decoder failed.
    @JavascriptInterface
    fun convertImage(base64: String, maxEdge: Int): String {
      return try {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val edge = if (maxEdge < 64) 2048 else maxEdge
        var bmp: android.graphics.Bitmap? = null
        if (Build.VERSION.SDK_INT >= 28) {
          bmp = android.graphics.ImageDecoder.decodeBitmap(
            android.graphics.ImageDecoder.createSource(java.nio.ByteBuffer.wrap(bytes))
          ) { decoder, info, _ ->
            decoder.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
            val big = maxOf(info.size.width, info.size.height)
            if (big > edge) {
              val k = edge.toFloat() / big
              decoder.setTargetSize(maxOf(1, (info.size.width * k).toInt()), maxOf(1, (info.size.height * k).toInt()))
            }
          }
        } else {
          val o = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
          android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, o)
          var sample = 1
          while (maxOf(o.outWidth, o.outHeight) / (sample * 2) >= edge) sample *= 2
          val raw = android.graphics.BitmapFactory.decodeByteArray(
            bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }
          )
          val orient = try {
            android.media.ExifInterface(java.io.ByteArrayInputStream(bytes))
              .getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, 1)
          } catch (e: Exception) { 1 }
          val deg = when (orient) { 6 -> 90f; 3 -> 180f; 8 -> 270f; else -> 0f }
          bmp = if (raw != null && deg != 0f) {
            android.graphics.Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, android.graphics.Matrix().apply { postRotate(deg) }, true)
          } else raw
        }
        if (bmp == null) return ""
        val flat = android.graphics.Bitmap.createBitmap(bmp.width, bmp.height, android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = Canvas(flat)
        canvas.drawColor(Color.WHITE)
        canvas.drawBitmap(bmp, 0f, 0f, null)
        val out = java.io.ByteArrayOutputStream()
        flat.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, out)
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      } catch (e: Throwable) {
        android.util.Log.w("MigaImage", "convertImage failed: $e")
        ""
      }
    }

    @JavascriptInterface
    fun setChrome(color: String, light: Boolean) {
      runOnUiThread {
        backdrop.top = Color.parseColor(color)
        backdrop.invalidateSelf()
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = light
        controller.isAppearanceLightNavigationBars = light
      }
    }

    // The colour at the bottom edge of the current screen (navigation bar area).
    @JavascriptInterface
    fun setBottom(color: String) {
      runOnUiThread {
        backdrop.bottom = Color.parseColor(color)
        backdrop.invalidateSelf()
      }
    }

    // False at the conversation list: the system then handles Back itself (back-to-home preview, then the app leaves).
    @JavascriptInterface
    fun setCanGoBack(can: Boolean) {
      runOnUiThread {
        canGoBack = can
        backCallback?.isEnabled = can
      }
    }

    @JavascriptInterface
    fun configureWatch(url: String, address: String, token: String) {
      watchUrl = url
      watchAddress = address
      watchToken = token
      tellWatcher(MigaWatchService.ACTION_CONFIGURE)
    }

    @JavascriptInterface
    fun clearWatch() {
      watchUrl = ""
      watchAddress = ""
      watchToken = ""
      watchQuiet = null
      pendingTapTag = null
      pendingLink = null
      tellWatcher(MigaWatchService.ACTION_CLEAR)
    }

    @JavascriptInterface
    fun markHandled(id: String) {
      tellWatcher(MigaWatchService.ACTION_HANDLED, id)
    }

    @JavascriptInterface
    fun setWatchQuiet(addresses: String) {
      watchQuiet = addresses
      if (watchToken.isEmpty()) return
      tellWatcher(MigaWatchService.ACTION_CONFIGURE)
    }

    @JavascriptInterface
    fun consumePendingTap(): String {
      val tag = pendingTapTag ?: return ""
      pendingTapTag = null
      return tag
    }

    @JavascriptInterface
    fun consumePendingLink(): String {
      val link = pendingLink ?: return ""
      pendingLink = null
      return link
    }
  }

  private companion object {
    const val LINK_HOST = "miga.vniverse77.com"
    const val MAX_LINK = 2048
    const val PAGE_AWAKE_MS = 55_000L // Chromium freezes a hidden page after 60 s
    const val PAGE_WAKE_MS = 8_000L // long enough to connect and store; the watcher waits 6 s
    // Shared across activity recreations so a worker from an old activity cannot race acknowledgment in a new one.
    val findStateLock = Any()
  }
}
