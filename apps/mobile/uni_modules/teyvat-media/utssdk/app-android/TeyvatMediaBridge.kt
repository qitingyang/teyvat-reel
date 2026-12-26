package uts.sdk.modules.teyvatMedia

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import androidx.documentfile.provider.DocumentFile
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.video.Frame
import androidx.media3.common.video.FrameProcessor
import androidx.media3.common.video.FrameWriter
import androidx.media3.common.video.SyncFenceWrapper
import androidx.media3.effect.DefaultGlFrameProcessor
import androidx.media3.transformer.CompositionPlayer
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** 原生对象与授权 URI 不越过此桥；UTS 只接收 JSON 字符串。 */
object TeyvatBridge {
  private const val TREE_FILE = "teyvat-library-tree.txt"
  private const val REQUEST_DIRECTORY = 41021
  private const val REQUEST_CARD = 41022
  private const val EXPORT_CACHE = "teyvat-export"
  private const val PREVIEW_CACHE = "teyvat-preview"
  private const val RENDER_CACHE = "teyvat-render"
  private val ELEMENTS = setOf("风", "岩", "雷", "草", "水", "火", "冰")
  private val DIRECTORIES = listOf(
    "角色片段" to "clip",
    "角色语音" to "voice",
    "元素动画" to "element",
    "BGM" to "bgm",
  )
  private val CLIP_EXT = setOf("mp4", "mov", "mkv", "webm", "m4v")
  private val AUDIO_EXT = setOf("mp3", "wav", "m4a", "aac", "flac", "ogg")
  private val BGM_EXT = setOf("mp3")
  private val ELEMENT_EXT = setOf("mp4", "mov", "webm", "m4v")
  private val IMAGE_EXT = setOf("png", "jpg", "jpeg", "webp")
  private val CARD_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$")
  private val SAFE_DIAGNOSTIC = Regex("^[A-Za-z_][A-Za-z0-9_.]{0,79}$")

  private val mainHandler = Handler(Looper.getMainLooper())
  private val worker = Executors.newCachedThreadPool()
  private val stateLock = Any()
  private val assetRecords = ConcurrentHashMap<String, AssetRecord>()
  private val assetUris = ConcurrentHashMap<String, Uri>()
  private val thumbnailCache = ConcurrentHashMap<String, String>()
  private val waveformCache = ConcurrentHashMap<String, String>()
  private val previewTasks = ConcurrentHashMap<String, PreviewTask>()
  private val exportTasks = ConcurrentHashMap<String, ExportTask>()
  private var initializing = false

  @Volatile
  private var directoryCallback: ((String) -> Unit)? = null

  @Volatile
  private var cardCallback: ((String) -> Unit)? = null

  @Volatile
  private var lastContext: Context? = null

  private data class Access(val state: String, val message: String?)

  private data class AssetRecord(
    val id: String,
    val kind: String,
    val label: String,
    val group: String?,
    val character: String?,
    val durationMs: Long?,
    val relativeRef: String,
    val available: Boolean,
    val issue: String?,
    val uri: Uri,
  )

  private data class ErrorInfo(val code: String, val message: String, val diagnostic: String?)

  private data class ExportedFileInfo(
    val fileName: String,
    val width: Int,
    val height: Int,
    val durationMs: Long,
    val displayLocation: String,
  )

  private class ExportTask(
    val taskId: String,
    val hex: String,
    val projectId: String,
    val projectRevision: String,
    val assetUriSnapshot: Map<String, Uri>,
    val width: Int,
    val height: Int,
    val initialTotalMs: Long,
    val outputFile: File,
  ) {
    @Volatile var status: String = "queued"
    @Volatile var phase: String = "preparing"
    @Volatile var percent: Int = 0
    @Volatile var completed: Long = 0L
    @Volatile var total: Long = max(1L, initialTotalMs)
    @Volatile var renderedDurationMs: Long = 0L
    @Volatile var error: ErrorInfo? = null
    @Volatile var exported: ExportedFileInfo? = null
    @Volatile var cancelled: Boolean = false
    @Volatile var engine: TeyvatExportEngine? = null
    val saveLock = Any()
  }

  private class PreviewTask(
    val taskId: String,
    val activity: Activity,
    val projectId: String,
    val projectRevision: String,
    val assetUriSnapshot: Map<String, Uri>,
    initialDurationMs: Long,
  ) {
    @Volatile var status: String = "loading"
    @Volatile var durationMs: Long = max(1L, initialDurationMs)
    @Volatile var released: Boolean = false
    @Volatile var hasRenderedFrame: Boolean = false
    @Volatile var desiredPositionMs: Long = 0L
    @Volatile var wantPlaying: Boolean = false
    @Volatile var hasSurfaceRect: Boolean = false
    @Volatile var surfaceX: Int = 0
    @Volatile var surfaceY: Int = 0
    @Volatile var surfaceWidth: Int = 0
    @Volatile var surfaceHeight: Int = 0
    @Volatile var error: ErrorInfo? = null
    @Volatile var buildResult: TeyvatCompositionBuilder.BuildResult? = null
    @Volatile var player: CompositionPlayer? = null
    @Volatile var surfaceView: SurfaceView? = null
    @Volatile var scrubbing: Boolean = false
    @Volatile var surfaceReady: Boolean = false
    @Volatile var prepared: Boolean = false
    var redrawScheduled: Boolean = false
  }

  private fun randomHex(length: Int): String =
    UUID.randomUUID().toString().replace("-", "").take(length)

  private fun nowIso(): String {
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    format.timeZone = TimeZone.getTimeZone("UTC")
    return format.format(Date())
  }

  private fun sanitizeDiagnostic(value: String?): String? {
    val trimmed = value?.trim().orEmpty()
    if (trimmed.isEmpty()) return null
    if (SAFE_DIAGNOSTIC.matches(trimmed)) return trimmed
    val prefix = trimmed.substringBefore(':').trim()
    return prefix.takeIf { it.contains('.') && SAFE_DIAGNOSTIC.matches(it) }
  }

  private fun okJson(value: Any?): String =
    JSONObject().put("ok", true).put("value", value ?: JSONObject.NULL).toString()

  private fun failJson(code: String, message: String, diagnostic: String?): String {
    val error = JSONObject().put("code", code).put("message", message)
    val safeDiagnostic = sanitizeDiagnostic(diagnostic)
    if (safeDiagnostic != null) error.put("diagnostic", safeDiagnostic)
    return JSONObject().put("ok", false).put("error", error).toString()
  }

  private fun reply(callback: (String) -> Unit, payload: String) {
    mainHandler.post { callback(payload) }
  }

  private fun accessJson(access: Access): JSONObject = JSONObject()
    .put("state", access.state)
    .put("message", access.message ?: JSONObject.NULL)

  private fun treeFile(context: Context): File = File(context.filesDir, TREE_FILE)

  private fun readTreeUri(context: Context): Uri? {
    return try {
      val file = treeFile(context)
      if (!file.isFile) return null
      val raw = file.readText(Charsets.UTF_8).trim()
      if (raw.isEmpty()) null else Uri.parse(raw)
    } catch (_: Throwable) {
      null
    }
  }

  private fun currentAccess(context: Context): Access {
    val uri = readTreeUri(context)
      ?: return Access("required", "尚未选择素材包。")
    val granted = try {
      context.contentResolver.persistedUriPermissions.any {
        it.uri == uri && it.isReadPermission
      }
    } catch (_: Throwable) {
      false
    }
    return if (granted) {
      Access("granted", null)
    } else {
      Access("required", "素材包已失效，请重新选择素材包。")
    }
  }

  private fun missingDirectoryIssue(message: String): JSONObject =
    JSONObject().put("code", "PARTIAL_SCAN").put("message", message)

  private fun emptySnapshot(access: Access, issueCode: String, issueMessage: String): JSONObject {
    val issues = JSONArray()
    issues.put(JSONObject().put("code", issueCode).put("message", issueMessage))
    return JSONObject()
      .put("access", accessJson(access))
      .put("items", JSONArray())
      .put("issues", issues)
      .put("scannedAt", nowIso())
  }

  @JvmStatic
  fun initialize(context: Context?, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      val idle = synchronized(stateLock) {
        if (initializing || hasActivePreview() || hasActiveExport()) {
          false
        } else {
          initializing = true
          previewTasks.clear()
          exportTasks.clear()
          true
        }
      }
      if (!idle) {
        reply(callback, failJson("EXPORT_IN_PROGRESS", "当前还有导出或预览正在进行，请稍后再试。", null))
        return@execute
      }
      try {
        val cleared = listOf(EXPORT_CACHE, PREVIEW_CACHE, RENDER_CACHE).all { name ->
          val directory = File(appContext.cacheDir, name)
          try {
            if (directory.exists()) directory.deleteRecursively()
            !directory.exists()
          } catch (_: Throwable) {
            false
          }
        }
        if (!cleared) {
          reply(callback, failJson("IO_FAILED", "应用暂时无法完成准备，请重新打开后再试。", null))
          return@execute
        }
        reply(callback, okJson(JSONObject().put("ok", true)))
      } finally {
        synchronized(stateLock) {
          initializing = false
        }
      }
    }
  }

  @JvmStatic
  fun getLibraryAccess(context: Context?, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, okJson(accessJson(Access("unavailable", "应用暂时无法完成操作，请重新打开后再试。"))))
      return
    }
    reply(callback, okJson(accessJson(currentAccess(context))))
  }

  @JvmStatic
  fun chooseMediaDirectory(activity: Activity?, callback: (String) -> Unit) {
    if (activity == null) {
      reply(callback, failJson("NOT_AUTHORIZED", "暂时无法选择文件夹，请稍后重试。", null))
      return
    }
    lastContext = activity.applicationContext
    directoryCallback = callback
    mainHandler.post {
      try {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
          addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
              Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
          )
        }
        activity.startActivityForResult(intent, REQUEST_DIRECTORY)
      } catch (error: Throwable) {
        directoryCallback = null
        callback(
          failJson(
            "UNSUPPORTED",
            "暂时无法选择文件夹，请稍后重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      }
    }
  }

  @JvmStatic
  fun scanMediaDirectory(context: Context?, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      try {
        val snapshot = scanSnapshot(appContext)
        reply(callback, okJson(snapshot))
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "UNKNOWN",
            "素材包暂时无法使用，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      }
    }
  }

  @JvmStatic
  fun handleActivityResult(requestCode: Int, resultCode: Int, data: Any?) {
    if (requestCode == REQUEST_DIRECTORY) {
      val callback = directoryCallback
      directoryCallback = null
      val context = lastContext
      if (resultCode != Activity.RESULT_OK) {
        callback?.invoke(okJson(null))
        return
      }
      val uri = (data as? Intent)?.data
      if (uri == null || context == null) {
        callback?.invoke(failJson("INVALID_INPUT", "所选素材包暂时无法使用，请重新选择。", null))
        return
      }
      try {
        context.contentResolver.takePersistableUriPermission(
          uri,
          Intent.FLAG_GRANT_READ_URI_PERMISSION,
        )
        treeFile(context).writeText(uri.toString(), Charsets.UTF_8)
      } catch (error: Throwable) {
        callback?.invoke(
          failJson(
            "PERMISSION_DENIED",
            "素材包暂时无法使用，请重新选择。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
        return
      }
      if (callback == null) return
      worker.execute {
        try {
          val snapshot = scanSnapshot(context)
          reply(callback, okJson(snapshot))
        } catch (error: Throwable) {
          reply(
            callback,
            failJson(
              "UNKNOWN",
              "素材包暂时无法使用，请重试。",
              error.javaClass.simpleName + ": " + (error.message ?: ""),
            ),
          )
        }
      }
      return
    }
    if (requestCode == REQUEST_CARD) {
      val callback = cardCallback
      cardCallback = null
      if (resultCode != Activity.RESULT_OK) {
        callback?.invoke(okJson(null))
        return
      }
      val context = lastContext
      val uri = (data as? Intent)?.data
      if (callback == null) return
      if (context == null || uri == null) {
        callback(failJson("INVALID_INPUT", "没有取得所选图片，请重新选择。", null))
        return
      }
      worker.execute {
        val payload = copyCardToPrivateDir(context, uri)
        reply(callback, payload)
      }
    }
  }

  private fun scanSnapshot(context: Context): JSONObject {
    var access = currentAccess(context)
    if (access.state != "granted") {
      val code = if (access.state == "unavailable") "AUTHORIZATION_REQUIRED" else "DIRECTORY_NOT_SELECTED"
      val message = access.message ?: "尚未选择素材包。"
      return emptySnapshot(access, code, message)
    }
    val treeUri = readTreeUri(context)
    if (treeUri == null) {
      access = Access("required", "尚未选择素材包。")
      return emptySnapshot(access, "DIRECTORY_NOT_SELECTED", "尚未选择素材包。")
    }
    val root = try {
      DocumentFile.fromTreeUri(context, treeUri)
    } catch (_: Throwable) {
      null
    }
    if (root == null || !root.exists() || !root.canRead()) {
      access = Access("required", "素材包不可用，请重新选择素材包。")
      return emptySnapshot(access, "DIRECTORY_UNAVAILABLE", "素材包不可用，请重新选择素材包。")
    }
    val issues = JSONArray()
    val records = ArrayList<AssetRecord>()
    val children = try {
      root.listFiles().toList()
    } catch (error: Throwable) {
      return emptySnapshot(
        access,
        "DIRECTORY_UNAVAILABLE",
        "素材包暂时无法使用，请重试。",
      )
    }
    for ((directoryName, kind) in DIRECTORIES) {
      val directory = children.firstOrNull { it.isDirectory && it.name == directoryName }
      if (directory == null) {
        issues.put(missingDirectoryIssue("未找到「$directoryName」文件夹，其中的素材暂时无法使用。"))
        continue
      }
      val files = ArrayList<Pair<String, DocumentFile>>()
      try {
        collectFiles(directory, "", 0, files)
      } catch (error: Throwable) {
        issues.put(JSONObject().put("code", "PARTIAL_SCAN").put("message", "检查「$directoryName」时出错，请确认文件夹完整后重试。"))
        continue
      }
      var accepted = 0
      for ((relativePath, document) in files) {
        val name = document.name ?: continue
        if (name.startsWith(".")) continue
        val dot = name.lastIndexOf('.')
        if (dot <= 0) continue
        val extension = name.substring(dot + 1).lowercase(Locale.US)
        val allowed = when (kind) {
          "clip" -> CLIP_EXT
          "bgm" -> BGM_EXT
          "element" -> ELEMENT_EXT
          else -> AUDIO_EXT
        }
        if (extension !in allowed) continue
        val label = if (kind == "bgm") name else name.substring(0, dot)
        if (label.isBlank()) continue
        val group = if (kind == "element") {
          if (label in ELEMENTS) label else ELEMENTS.firstOrNull { label.startsWith(it) }
        } else {
          null
        }
        if (kind == "element" && group == null) continue
        val relativeRef = if (kind == "bgm") label else relativePath
        val id = when (kind) {
          "clip" -> "clip:pack:$relativeRef"
          "voice" -> "voice:pack:$relativeRef"
          "bgm" -> "bgm:$relativeRef"
          else -> "element:$group"
        }
        if (records.any { it.id == id }) {
          if (kind == "bgm") {
            issues.put(
              JSONObject()
                .put("code", "PARTIAL_SCAN")
                .put("message", "背景音乐「$name」有重名文件，已保留其中一个。"),
            )
          }
          continue
        }
        val duration = readDuration(context, document.uri)
        val character = if (kind == "clip" || kind == "voice") label.trim() else null
        val issue = if (duration == null) "这个素材暂时无法使用。" else null
        val record = AssetRecord(
          id = id,
          kind = kind,
          label = label,
          group = group,
          character = character,
          durationMs = duration,
          relativeRef = relativeRef,
          available = duration != null,
          issue = issue,
          uri = document.uri,
        )
        records.add(record)
        accepted += 1
        if (duration == null) {
          issues.put(
            JSONObject()
              .put("code", "PARTIAL_SCAN")
              .put("message", "「$name」暂时无法使用。")
              .put("assetId", id),
          )
        }
      }
      if (accepted == 0) {
        issues.put(missingDirectoryIssue("「$directoryName」中没有找到可用的素材。"))
      }
    }
    records.sortWith(compareBy({ kindOrder(it.kind) }, { it.label }, { it.relativeRef }))
    val items = JSONArray()
    for (record in records) items.put(recordJson(record))
    synchronized(stateLock) {
      assetRecords.clear()
      assetUris.clear()
      for (record in records) {
        assetRecords[record.id] = record
        if (record.available) assetUris[record.id] = record.uri
      }
    }
    return JSONObject()
      .put("access", accessJson(access))
      .put("items", items)
      .put("issues", issues)
      .put("scannedAt", nowIso())
  }

  private fun kindOrder(kind: String): Int = when (kind) {
    "clip" -> 0
    "voice" -> 1
    "element" -> 2
    "bgm" -> 3
    else -> 4
  }

  private fun collectFiles(
    directory: DocumentFile,
    prefix: String,
    depth: Int,
    out: MutableList<Pair<String, DocumentFile>>,
  ) {
    if (depth > 4) return
    for (child in directory.listFiles()) {
      val name = child.name ?: continue
      if (name.startsWith(".")) continue
      if (child.isDirectory) {
        collectFiles(child, prefix + name + "/", depth + 1, out)
      } else if (child.isFile) {
        out.add((prefix + name) to child)
      }
    }
  }

  private fun readDuration(context: Context, uri: Uri): Long? {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(context, uri)
      val raw = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
      val value = raw?.toLongOrNull()
      if (value != null && value > 0L) value else null
    } catch (_: Throwable) {
      null
    } finally {
      try {
        retriever.release()
      } catch (_: Throwable) {}
    }
  }

  private fun recordJson(record: AssetRecord): JSONObject = JSONObject()
    .put("id", record.id)
    .put("kind", record.kind)
    .put("label", record.label)
    .put("group", record.group ?: JSONObject.NULL)
    .put("character", record.character ?: JSONObject.NULL)
    .put("durationMs", record.durationMs ?: JSONObject.NULL)
    .put("relativeRef", record.relativeRef)
    .put("available", record.available)
    .put("issue", record.issue ?: JSONObject.NULL)

  @JvmStatic
  fun pickCardImage(activity: Activity?, callback: (String) -> Unit) {
    if (activity == null) {
      reply(callback, failJson("NOT_FOUND", "暂时无法选择图片，请稍后重试。", null))
      return
    }
    lastContext = activity.applicationContext
    cardCallback = callback
    mainHandler.post {
      try {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = "image/*"
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.startActivityForResult(intent, REQUEST_CARD)
      } catch (error: Throwable) {
        cardCallback = null
        callback(
          failJson(
            "UNSUPPORTED",
            "暂时无法选择图片，请稍后重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      }
    }
  }

  private fun cardDirectory(context: Context): File = File(context.filesDir, "cards")

  private fun cardFile(context: Context, fileName: String): File? {
    if (!CARD_NAME.matches(fileName) || fileName.contains('/') || fileName.contains('\\')) return null
    val extension = fileName.substringAfterLast('.', "").lowercase(Locale.US)
    if (extension !in IMAGE_EXT) return null
    return try {
      val directory = cardDirectory(context).canonicalFile
      val target = File(directory, fileName).canonicalFile
      if (!target.path.startsWith(directory.path + File.separator)) null else target
    } catch (_: Throwable) {
      null
    }
  }

  private fun originalDisplayName(context: Context, uri: Uri): String? {
    val cursor = try {
      context.contentResolver.query(
        uri,
        arrayOf(OpenableColumns.DISPLAY_NAME),
        null,
        null,
        null,
      )
    } catch (_: Throwable) {
      null
    } ?: return null
    return try {
      if (cursor.moveToFirst()) cursor.getString(0) else null
    } catch (_: Throwable) {
      null
    } finally {
      cursor.close()
    }
  }

  private fun copyCardToPrivateDir(context: Context, uri: Uri): String {
    return try {
      val mime = context.contentResolver.getType(uri) ?: ""
      val displayName = originalDisplayName(context, uri) ?: ""
      val sourceExtension = displayName.substringAfterLast('.', "").lowercase(Locale.US)
      val extension = when {
        mime == "image/png" -> "png"
        mime == "image/jpeg" -> "jpg"
        mime == "image/webp" -> "webp"
        sourceExtension in IMAGE_EXT -> sourceExtension
        else -> return failJson("INVALID_INPUT", "请选择 PNG、JPG 或 WEBP 格式的名片图片。", "mime=" + mime)
      }
      val directory = cardDirectory(context)
      if (!directory.exists() && !directory.mkdirs()) {
        return failJson("IO_FAILED", "无法保存名片，请重试。", null)
      }
      val target = File(directory, "card-" + randomHex(16) + "." + extension)
      val input = context.contentResolver.openInputStream(uri)
        ?: return failJson("IO_FAILED", "无法打开所选图片，请重新选择。", null)
      try {
        input.use { source ->
          target.outputStream().use { sink -> source.copyTo(sink) }
        }
      } catch (error: Throwable) {
        target.delete()
        return failJson("IO_FAILED", "无法保存所选图片，请重试。", error.message)
      }
      if (!target.isFile || target.length() <= 0L) {
        target.delete()
        return failJson("IO_FAILED", "所选图片为空，请重新选择。", null)
      }
      okJson(JSONObject().put("fileName", target.name))
    } catch (error: Throwable) {
      failJson(
        "IO_FAILED",
        "无法保存名片，请重试。",
        error.javaClass.simpleName + ": " + (error.message ?: ""),
      )
    }
  }

  @JvmStatic
  fun inspectCardImage(context: Context?, fileName: String, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      val file = cardFile(appContext, fileName)
      if (file == null || !file.isFile) {
        reply(callback, failJson("NOT_FOUND", "名片图片已不存在，请重新选择。", null))
        return@execute
      }
      var bitmap: Bitmap? = null
      try {
        var originalWidth = 0
        var originalHeight = 0
        val source = ImageDecoder.createSource(file)
        bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
          originalWidth = info.size.width
          originalHeight = info.size.height
          val longest = max(originalWidth, originalHeight)
          if (longest > 1024) {
            val scale = 1024.0 / longest.toDouble()
            decoder.setTargetSize(
              max(1, (originalWidth * scale).roundToInt()),
              max(1, (originalHeight * scale).roundToInt()),
            )
          }
        }
        if (originalWidth <= 0 || originalHeight <= 0) {
          reply(callback, failJson("MEDIA_DECODE_FAILED", "无法打开这张名片图片，请重新选择。", null))
          return@execute
        }
        val output = ByteArrayOutputStream()
        val compressed = bitmap.compress(Bitmap.CompressFormat.JPEG, 88, output)
        if (!compressed) {
          reply(callback, failJson("MEDIA_DECODE_FAILED", "无法显示这张名片图片，请重新选择。", null))
          return@execute
        }
        val encoded = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
        reply(
          callback,
          okJson(
            JSONObject()
              .put("width", originalWidth)
              .put("height", originalHeight)
              .put("previewDataUri", "data:image/jpeg;base64," + encoded),
          ),
        )
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "MEDIA_DECODE_FAILED",
            "无法打开名片图片，请重新选择。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      } finally {
        try {
          bitmap?.recycle()
        } catch (_: Throwable) {}
      }
    }
  }

  @JvmStatic
  fun cropCardImage(
    context: Context?,
    sourceFileName: String,
    xText: String,
    yText: String,
    widthText: String,
    heightText: String,
    callback: (String) -> Unit,
  ) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val x = xText.toDoubleOrNull()
    val y = yText.toDoubleOrNull()
    val width = widthText.toDoubleOrNull()
    val height = heightText.toDoubleOrNull()
    if (
      x == null || y == null || width == null || height == null ||
      !x.isFinite() || !y.isFinite() || !width.isFinite() || !height.isFinite()
    ) {
      reply(callback, failJson("INVALID_INPUT", "无法裁剪这张名片图片，请重新调整。", "crop=parse"))
      return
    }
    if (x < 0.0 || y < 0.0 || width <= 0.0 || height <= 0.0 || x + width > 1.000001 || y + height > 1.000001) {
      reply(callback, failJson("INVALID_INPUT", "无法裁剪这张名片图片，请重新调整。", "crop=range"))
      return
    }
    val appContext = context.applicationContext
    val sourceFile = cardFile(appContext, sourceFileName)
    if (sourceFile == null || !sourceFile.isFile) {
      reply(callback, failJson("NOT_FOUND", "名片原图已不可用，请重新选择名片。", null))
      return
    }
    worker.execute {
      var sourceBitmap: Bitmap? = null
      var croppedBitmap: Bitmap? = null
      var tempFile: File? = null
      try {
        val source = ImageDecoder.createSource(sourceFile)
        sourceBitmap = ImageDecoder.decodeBitmap(source) { decoder, _, _ ->
          decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        val original = sourceBitmap
        if (original.width <= 0 || original.height <= 0) {
          reply(callback, failJson("MEDIA_DECODE_FAILED", "无法打开名片原图，请重新选择名片。", null))
          return@execute
        }
        val left = floor(x * original.width).toInt().coerceIn(0, original.width - 1)
        val top = floor(y * original.height).toInt().coerceIn(0, original.height - 1)
        val right = ceil((x + width) * original.width).toInt().coerceIn(left + 1, original.width)
        val bottom = ceil((y + height) * original.height).toInt().coerceIn(top + 1, original.height)
        croppedBitmap = Bitmap.createBitmap(original, left, top, right - left, bottom - top)
        val directory = cardDirectory(appContext)
        if (!directory.exists() && !directory.mkdirs()) {
          reply(callback, failJson("IO_FAILED", "无法保存名片，请重试。", null))
          return@execute
        }
        val temp = File(directory, "card-" + randomHex(16) + ".tmp")
        tempFile = temp
        temp.outputStream().use { output ->
          if (!croppedBitmap.compress(Bitmap.CompressFormat.JPEG, 92, output)) {
            reply(callback, failJson("IO_FAILED", "无法保存裁剪后的名片，请重试。", null))
            return@execute
          }
        }
        if (!temp.isFile || temp.length() <= 0L) {
          reply(callback, failJson("IO_FAILED", "无法保存裁剪后的名片，请重试。", null))
          return@execute
        }
        val target = File(directory, "card-" + randomHex(18) + ".jpg")
        val moved = try {
          temp.renameTo(target)
        } catch (_: Throwable) {
          false
        }
        if (!moved) {
          temp.copyTo(target, overwrite = false)
          temp.delete()
        }
        tempFile = null
        reply(
          callback,
          okJson(
            JSONObject().put("fileName", target.name),
          ),
        )
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "IO_FAILED",
            "无法保存裁剪后的名片，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      } finally {
        try {
          tempFile?.delete()
        } catch (_: Throwable) {}
        try {
          croppedBitmap?.recycle()
        } catch (_: Throwable) {}
        try {
          sourceBitmap?.recycle()
        } catch (_: Throwable) {}
      }
    }
  }

  @JvmStatic
  fun cleanupCardImages(context: Context?, referencedFileNamesJson: String, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val referenced = try {
      val array = JSONArray(referencedFileNamesJson)
      val names = HashSet<String>()
      for (index in 0 until array.length()) {
        val name = array.optString(index, "")
        if (name.isNotEmpty()) names.add(name)
      }
      names
    } catch (error: Throwable) {
      reply(callback, failJson("INVALID_INPUT", "名片图片暂时无法整理，请重新打开应用后再试。", error.message))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      try {
        val files = cardDirectory(appContext).listFiles()
        if (files != null) {
          for (file in files) {
            if (!file.isFile) continue
            val name = file.name
            if (!CARD_NAME.matches(name)) continue
            val extension = name.substringAfterLast('.', "").lowercase(Locale.US)
            if (extension !in IMAGE_EXT) continue
            if (referenced.contains(name)) continue
            file.delete()
          }
        }
        reply(callback, okJson(JSONObject().put("ok", true)))
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "IO_FAILED",
            "名片图片暂时无法整理，请稍后重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      }
    }
  }

  @JvmStatic
  fun removeCardImage(context: Context?, fileName: String, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      try {
        val target = cardFile(appContext, fileName)
        if (target == null) {
          reply(callback, okJson(null))
          return@execute
        }
        if (!target.exists()) {
          reply(callback, failJson("NOT_FOUND", "名片图片已经不存在。", null))
          return@execute
        }
        if (!target.delete()) {
          reply(callback, failJson("IO_FAILED", "无法移除名片图片，请重试。", null))
          return@execute
        }
        reply(callback, okJson(null))
      } catch (error: Throwable) {
        reply(
          callback,
          failJson("IO_FAILED", "无法移除名片图片，请重试。", error.javaClass.simpleName + ": " + (error.message ?: "")),
        )
      }
    }
  }

  @JvmStatic
  fun getVideoThumbnails(
    context: Context?,
    assetId: String,
    timesJson: String,
    callback: (String) -> Unit,
  ) {
    if (context == null || assetId.isEmpty()) {
      reply(callback, failJson("INVALID_INPUT", "角色缩略图暂时无法显示，请重试。", null))
      return
    }
    val times = try {
      val array = JSONArray(timesJson)
      val result = ArrayList<Long>()
      for (index in 0 until min(array.length(), 24)) {
        val value = array.optLong(index, -1L)
        if (value >= 0L) result.add(value)
      }
      result
    } catch (error: Throwable) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法显示角色缩略图，请重试。", error.message))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      val uri = resolveAssetUri(assetId)
      if (uri == null) {
        reply(callback, okJson(JSONObject().put("frames", JSONArray())))
        return@execute
      }
      val frames = JSONArray()
      val retriever = MediaMetadataRetriever()
      val startedAt = System.currentTimeMillis()
      try {
        retriever.setDataSource(appContext, uri)
        for (timeMs in times) {
          val cacheKey = "$assetId@$timeMs"
          val cached = thumbnailCache[cacheKey]
          if (cached != null) {
            frames.put(JSONObject().put("timeMs", timeMs).put("dataUri", cached))
            continue
          }
          if (System.currentTimeMillis() - startedAt > 8000L) break
          var bitmap: Bitmap? = null
          var scaled: Bitmap? = null
          try {
            bitmap = retriever.getScaledFrameAtTime(
              timeMs * 1000L,
              MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
              192,
              108,
            )
            if (bitmap == null) {
              bitmap = retriever.getFrameAtTime(
                timeMs * 1000L,
                MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
              )
            }
            val frame = bitmap ?: continue
            scaled = fitBitmap(frame, 192, 108)
            val output = ByteArrayOutputStream()
            scaled.compress(Bitmap.CompressFormat.JPEG, 68, output)
            val dataUri = "data:image/jpeg;base64," +
              Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
            if (thumbnailCache.size > 600) thumbnailCache.clear()
            thumbnailCache[cacheKey] = dataUri
            frames.put(JSONObject().put("timeMs", timeMs).put("dataUri", dataUri))
          } catch (_: Throwable) {
            // 单个时间点抽帧失败不阻断同素材其余帧。
          } finally {
            if (scaled != null && scaled !== bitmap) {
              try { scaled.recycle() } catch (_: Throwable) {}
            }
            try { bitmap?.recycle() } catch (_: Throwable) {}
          }
        }
        reply(callback, okJson(JSONObject().put("frames", frames)))
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "MEDIA_DECODE_FAILED",
            "角色缩略图暂时无法显示。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      } finally {
        try { retriever.release() } catch (_: Throwable) {}
      }
    }
  }

  @JvmStatic
  fun getAudioWaveform(
    context: Context?,
    assetId: String,
    bucketsText: String,
    mode: String,
    callback: (String) -> Unit,
  ) {
    val buckets = bucketsText.toIntOrNull() ?: 120
    if (context == null || assetId.isEmpty() || buckets < 16 || buckets > 32000) {
      reply(callback, failJson("INVALID_INPUT", "音频波形暂时无法显示，请重试。", null))
      return
    }
    if (mode != "peak" && mode != "rms") {
      reply(callback, failJson("INVALID_INPUT", "音频波形暂时无法显示，请重试。", null))
      return
    }
    val cacheKey = "$assetId:$buckets:$mode"
    val cached = waveformCache[cacheKey]
    if (cached != null) {
      reply(callback, okJson(JSONObject().put("peaks", JSONArray(cached))))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      val uri = resolveAssetUri(assetId)
      if (uri == null) {
        reply(callback, failJson("NOT_FOUND", "找不到该音频素材，请重新检查素材包。", null))
        return@execute
      }
      try {
        val peaks = decodeAudioPeaks(appContext, uri, buckets, mode == "rms")
        if (peaks == null) {
          reply(callback, failJson("MEDIA_DECODE_FAILED", "音频波形暂时无法显示，请重试。", null))
          return@execute
        }
        val array = JSONArray()
        for (value in peaks) array.put(value)
        waveformCache[cacheKey] = array.toString()
        reply(callback, okJson(JSONObject().put("peaks", array)))
      } catch (error: Throwable) {
        reply(
          callback,
          failJson(
            "MEDIA_DECODE_FAILED",
            "音频波形暂时无法显示，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          ),
        )
      }
    }
  }

  private fun resolveAssetUri(assetId: String): Uri? {
    assetUris[assetId]?.let { return it }
    val record = assetRecords[assetId] ?: return null
    return if (record.available) record.uri else null
  }

  private fun fitBitmap(source: Bitmap, targetWidth: Int, targetHeight: Int): Bitmap {
    if (source.width == targetWidth && source.height == targetHeight) {
      return Bitmap.createBitmap(source)
    }
    return Bitmap.createScaledBitmap(source, targetWidth, targetHeight, true)
  }

  private fun decodeAudioPeaks(
    context: Context,
    uri: Uri,
    buckets: Int,
    useRms: Boolean,
  ): IntArray? {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    try {
      extractor.setDataSource(context, uri, null)
      var trackIndex = -1
      var mime = ""
      for (index in 0 until extractor.trackCount) {
        val format = extractor.getTrackFormat(index)
        val candidate = format.getString(MediaFormat.KEY_MIME) ?: continue
        if (candidate.startsWith("audio/")) {
          trackIndex = index
          mime = candidate
          break
        }
      }
      if (trackIndex < 0 || mime.isEmpty()) return null
      extractor.selectTrack(trackIndex)

      val decoder = MediaCodec.createDecoderByType(mime)
      codec = decoder
      decoder.configure(extractor.getTrackFormat(trackIndex), null, null, 0)
      decoder.start()

      val localPeaks = ArrayList<Int>()
      val localRms = ArrayList<Double>()
      val info = MediaCodec.BufferInfo()
      var inputEnded = false
      var outputEnded = false
      val startedAt = System.currentTimeMillis()
      while (!outputEnded && System.currentTimeMillis() - startedAt < 20000L) {
        if (!inputEnded) {
          val inputIndex = decoder.dequeueInputBuffer(2000L)
          if (inputIndex >= 0) {
            val inputBuffer: ByteBuffer = decoder.getInputBuffer(inputIndex) ?: continue
            val sampleSize = extractor.readSampleData(inputBuffer, 0)
            if (sampleSize < 0) {
              decoder.queueInputBuffer(
                inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM,
              )
              inputEnded = true
            } else {
              decoder.queueInputBuffer(
                inputIndex, 0, sampleSize, extractor.sampleTime, 0,
              )
              extractor.advance()
            }
          }
        }
        val outputIndex = decoder.dequeueOutputBuffer(info, 2000L)
        if (outputIndex >= 0) {
          if (info.size > 0) {
            val outputBuffer: ByteBuffer? = decoder.getOutputBuffer(outputIndex)
            if (outputBuffer != null) {
              outputBuffer.position(info.offset)
              outputBuffer.limit(info.offset + info.size)
              outputBuffer.order(ByteOrder.LITTLE_ENDIAN)
              var peak = 0
              var energy = 0.0
              var count = 0
              while (outputBuffer.remaining() >= 2) {
                val value = abs(outputBuffer.short.toInt())
                if (value > peak) peak = value
                energy += value.toDouble() * value.toDouble()
                count += 1
                if (count >= 512) {
                  localPeaks.add(peak)
                  localRms.add(sqrt(energy / count))
                  peak = 0
                  energy = 0.0
                  count = 0
                }
              }
              if (count > 0) {
                localPeaks.add(peak)
                localRms.add(sqrt(energy / count))
              }
            }
          }
          decoder.releaseOutputBuffer(outputIndex, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
            outputEnded = true
          }
        } else if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          // 格式变化后继续使用解码器输出缓冲。
        }
      }
      if (localPeaks.isEmpty()) return null
      val source = if (useRms) localRms else localPeaks.map { it.toDouble() }
      val sorted = source.sorted()
      val referenceIndex = min(sorted.size - 1, (sorted.size * 0.96).toInt())
      val reference = max(sorted[referenceIndex], if (useRms) 1.0 else 64.0)
      val outputBuckets = min(buckets, source.size)
      val result = IntArray(outputBuckets)
      for (index in 0 until outputBuckets) {
        val from = (index * source.size) / outputBuckets
        val to = max(from + 1, ((index + 1) * source.size) / outputBuckets)
          .coerceAtMost(source.size)
        var value = 0.0
        if (useRms) {
          var energy = 0.0
          for (cursor in from until to) energy += source[cursor] * source[cursor]
          value = sqrt(energy / (to - from))
        } else {
          for (cursor in from until to) {
            if (source[cursor] > value) value = source[cursor]
          }
        }
        result[index] = ((value / reference) * 100.0)
          .roundToInt()
          .coerceIn(if (value > 0.0) 6 else 2, 100)
      }
      return result
    } finally {
      try { codec?.stop() } catch (_: Throwable) {}
      try { codec?.release() } catch (_: Throwable) {}
      try { extractor.release() } catch (_: Throwable) {}
    }
  }

  @JvmStatic
  fun startPreview(
    activity: Activity?,
    planJson: String,
    projectId: String,
    projectRevision: String,
    callback: (String) -> Unit,
  ) {
    if (activity == null) {
      reply(callback, failJson("NOT_FOUND", "暂时无法打开预览，请稍后重试。", null))
      return
    }
    if (projectId.isEmpty() || projectRevision.isEmpty()) {
      reply(callback, failJson("INVALID_INPUT", "项目已发生变化，请重新打开项目后再预览。", null))
      return
    }
    val plan = try {
      JSONObject(planJson)
    } catch (error: Throwable) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法打开预览，请重新打开项目后再试。", error.message))
      return
    }
    val width = plan.optInt("width", 0)
    val height = plan.optInt("height", 0)
    val totalSeconds = plan.optDouble("totalDuration", 0.0)
    val sections = plan.optJSONArray("sections")
    val opening = plan.optJSONObject("opening")
    if (width <= 0 || height <= 0 || !totalSeconds.isFinite() || totalSeconds <= 0.0) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法打开预览，请重新打开项目后再试。", null))
      return
    }
    if ((sections == null || sections.length() == 0) && opening == null) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法打开预览，请重新打开项目后再试。", null))
      return
    }
    var conflict = ""
    var conflictCode = "EXPORT_IN_PROGRESS"
    var conflictDiagnostic: String? = null
    val task = synchronized(stateLock) {
      pruneFinishedPreviewTasks()
      val uriSnapshot = assetUris.toMap()
      when {
        initializing -> {
          conflict = "应用正在准备，请稍后再试。"
          null
        }
        uriSnapshot.isEmpty() -> {
          conflictCode = "NOT_AUTHORIZED"
          conflict = "请先在“素材”页选择素材包。"
          null
        }
        hasActiveExport() -> {
          conflict = "正在导出成片，请等待完成或取消后再预览。"
          null
        }
        hasActivePreview() -> {
          conflict = "预览正在准备中，请稍后重试。"
          null
        }
        else -> {
          val missing = firstMissingAsset(plan, uriSnapshot)
          if (missing != null) {
            conflictCode = "NOT_FOUND"
            conflict = "部分素材已无法使用，请重新选择素材包后再预览。"
            conflictDiagnostic = "missing=$missing"
            return@synchronized null
          }
          val taskId = "preview_" + randomHex(16)
          PreviewTask(
            taskId = taskId,
            activity = activity,
            projectId = projectId,
            projectRevision = projectRevision,
            assetUriSnapshot = uriSnapshot,
            initialDurationMs = max(1L, (totalSeconds * 1000.0).toLong()),
          ).also { previewTasks[taskId] = it }
        }
      }
    }
    if (task == null) {
      reply(callback, failJson(conflictCode, conflict, conflictDiagnostic))
      return
    }
    reply(callback, okJson(previewSnapshotJson(task)))
    worker.execute { buildPreviewComposition(task, plan) }
  }

  private fun buildPreviewComposition(task: PreviewTask, plan: JSONObject) {
    if (task.released) return
    val built = try {
      val previewUris = TeyvatPreviewProxy.prepare(
        context = task.activity.applicationContext,
        plan = plan,
        assetUris = task.assetUriSnapshot,
        isCancelled = { task.released },
      )
      if (task.released) return
      TeyvatCompositionBuilder(
        context = task.activity.applicationContext,
        planJson = plan,
        resolveUri = { assetId -> previewUris[assetId] ?: task.assetUriSnapshot[assetId] },
        deferEndFrames = true,
      ).build()
    } catch (error: Throwable) {
      android.util.Log.e(
        "TeyvatPreview",
        "buildPreviewComposition failed: ${error.javaClass.simpleName}",
      )
      mainHandler.post {
        if (!task.released) {
          failPreview(
            task,
            "EXPORT_FAILED",
            "预览画面暂时无法显示，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          )
        }
      }
      return
    }
    mainHandler.post {
      if (task.released) {
        built.release()
        return@post
      }
      val activity = task.activity
      if (activity.isFinishing || activity.isDestroyed) {
        built.release()
        failPreview(task, "MEDIA_DECODE_FAILED", "编辑页已关闭，请重新进入。", null)
        return@post
      }
      task.durationMs = max(1L, built.durationMs)
      task.buildResult = built
      task.error = null
      task.status = "loading"
      if (task.hasSurfaceRect) initializePreviewPlayer(task)
    }
  }

  private fun initializePreviewPlayer(task: PreviewTask) {
    if (task.released || task.status == "failed" || task.player != null) return
    val built = task.buildResult ?: return
    if (!task.hasSurfaceRect) return
    val activity = task.activity
    if (activity.isFinishing || activity.isDestroyed) {
      failPreview(task, "MEDIA_DECODE_FAILED", "编辑页已关闭，请重新进入。", null)
      return
    }
    var player: CompositionPlayer? = null
    var surfaceView: SurfaceView? = null
    try {
      val defaultFrameProcessorFactory =
        DefaultGlFrameProcessor.Factory.Builder(activity).build()
      val previewFrameProcessorFactory = object : FrameProcessor.Factory {
        override fun create(
          frameWriter: FrameWriter,
          executor: Executor,
          listener: FrameProcessor.Listener,
        ): FrameProcessor {
          val forwardingListener = object : FrameProcessor.Listener {
            override fun onWakeup() {
              listener.onWakeup()
            }

            override fun onError(error: VideoFrameProcessingException) {
              listener.onError(error)
            }

            override fun onFrameProcessed(frame: Frame, syncFence: SyncFenceWrapper?) {
              val contentTimeUs = frame.contentTimeUs
              if (contentTimeUs >= 0L) {
                mainHandler.post {
                  handlePreviewFrameProcessed(task, contentTimeUs / 1000L)
                }
              }
              listener.onFrameProcessed(frame, syncFence)
            }
          }
          return defaultFrameProcessorFactory.create(frameWriter, executor, forwardingListener)
        }
      }
      val previewPlayer = CompositionPlayer.Builder(activity)
        .setFrameProcessorFactory(previewFrameProcessorFactory)
        .experimentalSetEnableReplayableCache(true)
        .build()
      player = previewPlayer
      val previewSurface = SurfaceView(activity)
      surfaceView = previewSurface
      previewSurface.visibility = View.VISIBLE
      val root = activity.findViewById<ViewGroup>(android.R.id.content)
      root.addView(
        previewSurface,
        ViewGroup.LayoutParams(
          max(1, task.surfaceWidth),
          max(1, task.surfaceHeight),
        ),
      )
      task.player = previewPlayer
      task.surfaceView = previewSurface
      task.prepared = false
      task.surfaceReady = false
      task.hasRenderedFrame = false
      previewPlayer.addListener(
        object : Player.Listener {
          override fun onRenderedFirstFrame() {
            if (task.released) return
            val positionMs = try {
              previewPlayer.currentPosition
            } catch (_: Throwable) {
              task.desiredPositionMs
            }
            android.util.Log.i(
              "TeyvatPreview",
              "first frame rendered positionMs=$positionMs desiredMs=${task.desiredPositionMs}",
            )
          }

          override fun onPlaybackStateChanged(playbackState: Int) {
            if (task.released) return
            when (playbackState) {
              Player.STATE_READY -> {
                if (!task.wantPlaying) {
                  task.status = "ready"
                  val target = clampPreviewPosition(task, task.desiredPositionMs)
                  if (abs(previewPlayer.currentPosition - target) > 24L) {
                    previewPlayer.seekTo(target)
                  } else if (
                    !task.scrubbing &&
                    task.surfaceReady &&
                    task.hasRenderedFrame
                  ) {
                    schedulePreviewSurfaceRedraw(task, 48L)
                  }
                } else if (task.status != "playing") {
                  task.status = "playing"
                }
              }
              Player.STATE_ENDED -> {
                task.wantPlaying = false
                task.desiredPositionMs = task.durationMs
                task.status = "ended"
              }
            }
          }

          override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (task.released) return
            if (isPlaying) {
              task.status = "playing"
            } else if (task.wantPlaying && previewPlayer.playbackState != Player.STATE_ENDED) {
              task.status = "playing"
            } else if (previewPlayer.playbackState == Player.STATE_READY) {
              task.status = "ready"
            }
          }

          override fun onPlayerError(error: PlaybackException) {
            android.util.Log.e(
              "TeyvatPreview",
              "player error: ${error.javaClass.simpleName}",
            )
            mainHandler.post {
              if (!task.released) {
                failPreview(
                  task,
                  "MEDIA_DECODE_FAILED",
                  "预览暂时无法播放，请重试。",
                  error.javaClass.simpleName + ": " + (error.message ?: ""),
                )
              }
            }
          }
        },
      )
      previewPlayer.setComposition(built.composition)
      previewPlayer.setScrubbingModeEnabled(false)
      previewPlayer.setVideoSurfaceView(previewSurface)
      previewSurface.holder.addCallback(
        object : SurfaceHolder.Callback {
          override fun surfaceCreated(holder: SurfaceHolder) {
            handlePreviewSurfaceReady(task, holder)
          }

          override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
            handlePreviewSurfaceReady(task, holder)
          }

          override fun surfaceDestroyed(holder: SurfaceHolder) {
            task.surfaceReady = false
          }
        },
      )
      applyPreviewSurfaceRect(task)
      if (previewSurface.holder.surface.isValid) {
        handlePreviewSurfaceReady(task, previewSurface.holder)
      }
    } catch (error: Throwable) {
      android.util.Log.e(
        "TeyvatPreview",
        "initialize preview player failed: ${error.javaClass.simpleName}",
      )
      task.player = null
      task.surfaceView = null
      try {
        surfaceView?.let { view ->
          (view.parent as? ViewGroup)?.removeView(view)
        }
        player?.release()
      } catch (_: Throwable) {
        // 清理失败仍须进入统一的失败状态。
      }
      failPreview(
        task,
        "MEDIA_DECODE_FAILED",
        "预览画面暂时无法显示，请重试。",
        error.javaClass.simpleName + ": " + (error.message ?: ""),
      )
    }
  }

  private fun handlePreviewFrameProcessed(task: PreviewTask, framePositionMs: Long) {
    if (task.released || task.status == "failed") return
    if (!task.hasRenderedFrame) {
      task.hasRenderedFrame = true
      if (task.wantPlaying) {
        if (task.status != "playing") task.status = "playing"
      } else if (task.player?.playbackState == Player.STATE_READY) {
        task.status = "ready"
      }
      android.util.Log.i(
        "TeyvatPreview",
        "frame processed positionMs=$framePositionMs desiredMs=${task.desiredPositionMs}",
      )
    }
  }

  private fun handlePreviewSurfaceReady(task: PreviewTask, holder: SurfaceHolder) {
    if (task.released || task.status == "failed" || !holder.surface.isValid) return
    task.surfaceReady = true
    val player = task.player ?: return
    if (!task.prepared) {
      task.prepared = true
      try {
        previewPlayerPrepareAndSeek(task, player)
      } catch (error: Throwable) {
        failPreview(
          task,
          "MEDIA_DECODE_FAILED",
          "预览画面暂时无法显示，请重试。",
          error.javaClass.simpleName + ": " + (error.message ?: ""),
        )
      }
      return
    }
    if (!task.wantPlaying) {
      schedulePreviewSurfaceRedraw(task, 48L)
    }
  }

  private fun previewPlayerPrepareAndSeek(task: PreviewTask, previewPlayer: CompositionPlayer) {
    if (task.released || task.status == "failed") return
    previewPlayer.prepare()
    previewPlayer.seekTo(clampPreviewPosition(task, task.desiredPositionMs))
    if (task.wantPlaying) {
      task.status = "playing"
      previewPlayer.play()
    }
  }

  private fun failPreview(task: PreviewTask, code: String, message: String, diagnostic: String?) {
    if (task.released) return
    android.util.Log.e("TeyvatPreview", "fail code=$code")
    task.error = ErrorInfo(code, message, sanitizeDiagnostic(diagnostic))
    task.status = "failed"
    task.wantPlaying = false
    task.surfaceReady = false
    task.prepared = false
    task.redrawScheduled = false
    releasePreviewResources(task)
  }

  private fun releasePreviewResources(task: PreviewTask) {
    task.surfaceReady = false
    task.prepared = false
    task.hasRenderedFrame = false
    val player = task.player
    task.player = null
    if (player != null) {
      try {
        task.desiredPositionMs = clampPreviewPosition(task, player.currentPosition)
        player.pause()
      } catch (_: Throwable) {
        // 无法读取位置时仍释放播放器。
      }
    }
    val surfaceView = task.surfaceView
    task.surfaceView = null
    try {
      surfaceView?.let { view ->
        view.visibility = View.GONE
        (view.parent as? ViewGroup)?.removeView(view)
      }
    } catch (_: Throwable) {
      // Surface 可能已被系统移除，仍须释放播放器。
    }
    try {
      player?.release()
    } catch (_: Throwable) {
      // 播放器释放失败仍须回收合成资源。
    }
    val built = task.buildResult
    task.buildResult = null
    try {
      built?.release()
    } catch (_: Throwable) {
      // 合成资源释放失败不能阻塞重新预览。
    }
  }

  private fun clampPreviewPosition(task: PreviewTask, positionMs: Long): Long =
    positionMs.coerceIn(0L, max(0L, task.durationMs))

  private fun schedulePreviewSurfaceRedraw(task: PreviewTask, delayMs: Long) {
    if (task.redrawScheduled) return
    task.redrawScheduled = true
    mainHandler.postDelayed({
      task.redrawScheduled = false
      if (task.released || task.status == "failed") return@postDelayed
      if (!task.hasSurfaceRect || !task.surfaceReady || task.wantPlaying || task.scrubbing) {
        return@postDelayed
      }
      if (!task.hasRenderedFrame) return@postDelayed
      val player = task.player ?: return@postDelayed
      try {
        if (!task.prepared || player.playbackState != Player.STATE_READY) return@postDelayed
        val target = clampPreviewPosition(task, task.desiredPositionMs)
        if (abs(player.currentPosition - target) <= 24L) {
          player.experimentalRedrawLastFrame()
        }
      } catch (_: Throwable) {
        // 偶发重绘失败不影响后续播放与定位。
      }
    }, delayMs)
  }

  private fun applyPreviewSurfaceRect(task: PreviewTask) {
    val view = task.surfaceView ?: return
    if (!task.hasSurfaceRect) {
      view.visibility = View.GONE
      return
    }
    val width = max(1, task.surfaceWidth)
    val height = max(1, task.surfaceHeight)
    val params = view.layoutParams
    if (params != null && (params.width != width || params.height != height)) {
      params.width = width
      params.height = height
      view.layoutParams = params
    }
    view.x = task.surfaceX.toFloat()
    view.y = task.surfaceY.toFloat()
    view.visibility = View.VISIBLE
  }

  @JvmStatic
  fun seekPreview(
    taskId: String,
    positionMs: String,
    scrubbing: Boolean,
    callback: (String) -> Unit,
  ) {
    mainHandler.post {
      val task = previewTasks[taskId]
      if (task == null || task.released) {
        callback(failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
        return@post
      }
      if (task.status == "failed") {
        callback(okJson(previewSnapshotJson(task)))
        return@post
      }
      val requested = positionMs.toLongOrNull()
      if (requested == null) {
        callback(failJson("INVALID_INPUT", "无法跳转到这个时间点，请重试。", null))
        return@post
      }
      val target = clampPreviewPosition(task, requested)
      val player = task.player
      if (scrubbing && task.wantPlaying) {
        task.wantPlaying = false
        try {
          player?.pause()
        } catch (_: Throwable) {
          // 停止播放失败仍继续定位。
        }
      }
      task.desiredPositionMs = target
      task.scrubbing = scrubbing
      if (player != null) {
        try {
          val wasScrubbing = player.isScrubbingModeEnabled()
          if (scrubbing) {
            player.setScrubbingModeEnabled(scrubbing)
            player.seekTo(target)
          } else {
            if (wasScrubbing) player.seekTo(target)
            player.setScrubbingModeEnabled(scrubbing)
            if (!wasScrubbing) player.seekTo(target)
          }
          if (!scrubbing && !task.wantPlaying && player.playbackState == Player.STATE_READY) {
            task.status = "ready"
            schedulePreviewSurfaceRedraw(task, 48L)
          }
        } catch (error: Throwable) {
          failPreview(
            task,
            "MEDIA_DECODE_FAILED",
            "无法跳转到这个时间点，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          )
        }
      }
      callback(okJson(previewSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun setPreviewPlaying(taskId: String, playing: Boolean, callback: (String) -> Unit) {
    mainHandler.post {
      val task = previewTasks[taskId]
      if (task == null || task.released) {
        callback(failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
        return@post
      }
      if (task.status == "failed") {
        callback(okJson(previewSnapshotJson(task)))
        return@post
      }
      val player = task.player
      if (player != null) {
        try {
          task.scrubbing = false
          if (playing) {
            val atEnd =
              player.playbackState == Player.STATE_ENDED ||
                task.desiredPositionMs >= max(0L, task.durationMs - 32L)
            if (atEnd) {
              task.desiredPositionMs = 0L
              player.seekTo(0L)
            } else if (player.currentPosition != task.desiredPositionMs) {
              player.seekTo(task.desiredPositionMs)
            }
            player.setScrubbingModeEnabled(false)
            task.wantPlaying = true
            task.status = "playing"
            player.play()
          } else {
            task.desiredPositionMs = clampPreviewPosition(task, player.currentPosition)
            task.wantPlaying = false
            player.pause()
            if (player.playbackState == Player.STATE_READY) task.status = "ready"
          }
        } catch (error: Throwable) {
          failPreview(
            task,
            "MEDIA_DECODE_FAILED",
            "无法继续播放，请重试。",
            error.javaClass.simpleName + ": " + (error.message ?: ""),
          )
        }
      } else if (playing) {
        task.wantPlaying = true
        task.status = "playing"
      } else {
        task.wantPlaying = false
        task.status = "loading"
      }
      callback(okJson(previewSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun attachPreviewSurface(
    taskId: String,
    x: String,
    y: String,
    width: String,
    height: String,
    callback: (String) -> Unit,
  ) {
    mainHandler.post {
      val task = previewTasks[taskId]
      if (task == null || task.released) {
        callback(failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
        return@post
      }
      val xValue = x.toFloatOrNull()
      val yValue = y.toFloatOrNull()
      val widthValue = width.toFloatOrNull()
      val heightValue = height.toFloatOrNull()
      if (
        xValue == null ||
        yValue == null ||
        widthValue == null ||
        heightValue == null ||
        !xValue.isFinite() ||
        !yValue.isFinite() ||
        !widthValue.isFinite() ||
        !heightValue.isFinite() ||
        widthValue < 1f ||
        heightValue < 1f
      ) {
        callback(failJson("INVALID_INPUT", "预览画面暂时无法显示，请重试。", null))
        return@post
      }
      val density = task.activity.resources.displayMetrics.density
      task.surfaceX = (xValue * density).roundToInt()
      task.surfaceY = (yValue * density).roundToInt()
      task.surfaceWidth = max(1, (widthValue * density).roundToInt())
      task.surfaceHeight = max(1, (heightValue * density).roundToInt())
      task.hasSurfaceRect = true
      task.scrubbing = false
      val hadPlayer = task.player != null
      applyPreviewSurfaceRect(task)
      if (!hadPlayer) {
        initializePreviewPlayer(task)
      } else if (!task.wantPlaying && task.prepared) {
        schedulePreviewSurfaceRedraw(task, 48L)
      }
      callback(okJson(previewSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun detachPreviewSurface(taskId: String, callback: (String) -> Unit) {
    mainHandler.post {
      val task = previewTasks[taskId]
      if (task == null || task.released) {
        callback(failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
        return@post
      }
      task.hasSurfaceRect = false
      task.surfaceReady = false
      task.scrubbing = false
      val wasPlaying = task.wantPlaying
      task.wantPlaying = false
      val player = task.player
      if (player != null) {
        try {
          task.desiredPositionMs = clampPreviewPosition(task, player.currentPosition)
          player.pause()
        } catch (_: Throwable) {
          // 暂停失败仍继续隐藏 Surface。
        }
      }
      task.surfaceView?.let { view ->
        view.visibility = View.GONE
      }
      if (wasPlaying && task.status == "playing") {
        task.status = if (player?.playbackState == Player.STATE_ENDED) "ended" else "ready"
      }
      callback(okJson(previewSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun getPreviewTask(taskId: String, callback: (String) -> Unit) {
    mainHandler.post {
      val task = previewTasks[taskId]
      if (task == null) {
        callback(failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
        return@post
      }
      callback(okJson(previewSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun releasePreviewTask(taskId: String, callback: (String) -> Unit) {
    val task = previewTasks[taskId]
    if (task == null) {
      reply(callback, failJson("NOT_FOUND", "当前预览已结束，请重新开始。", null))
      return
    }
    task.released = true
    task.wantPlaying = false
    mainHandler.post {
      releasePreviewResources(task)
      task.status = "ended"
      val snapshot = previewSnapshotJson(task)
      previewTasks.remove(taskId)
      callback(okJson(snapshot))
    }
  }

  private fun previewSnapshotJson(task: PreviewTask): JSONObject {
    val player = task.player
    var positionMs = task.desiredPositionMs
    var playing = task.wantPlaying
    if (player != null) {
      try {
        positionMs = when (player.playbackState) {
          Player.STATE_ENDED -> task.durationMs
          else -> player.currentPosition
        }
        playing = task.wantPlaying
      } catch (_: Throwable) {
        // 播放器释放期间沿用最近目标位置。
      }
    }
    val error = task.error?.let { errorJson(it) } ?: JSONObject.NULL
    return JSONObject()
      .put("taskId", task.taskId)
      .put("projectId", task.projectId)
      .put("projectRevision", task.projectRevision)
      .put("status", task.status)
      .put("positionMs", clampPreviewPosition(task, positionMs))
      .put("durationMs", task.durationMs)
      .put("playing", playing)
      .put("hasRenderedFrame", task.hasRenderedFrame)
      .put("error", error)
  }

  @JvmStatic
  fun startExport(
    context: Context?,
    planJson: String,
    projectId: String,
    projectRevision: String,
    callback: (String) -> Unit,
  ) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val plan = try {
      JSONObject(planJson)
    } catch (error: Throwable) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法开始导出，请重新打开项目后再试。", error.message))
      return
    }
    val width = plan.optInt("width", 0)
    val height = plan.optInt("height", 0)
    if (width <= 0 || height <= 0) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法开始导出，请重新打开项目后再试。", null))
      return
    }
    val sections = plan.optJSONArray("sections")
    if (sections == null || sections.length() == 0) {
      reply(callback, failJson("INVALID_INPUT", "暂时无法开始导出，请重新打开项目后再试。", null))
      return
    }
    val appContext = context.applicationContext
    val cacheDirectory = File(appContext.cacheDir, EXPORT_CACHE)
    if (!cacheDirectory.exists() && !cacheDirectory.mkdirs()) {
      reply(callback, failJson("IO_FAILED", "暂时无法开始导出，请稍后重试。", null))
      return
    }
    val totalSeconds = plan.optDouble("totalDuration", 0.0)
    val initialTotalMs = max(1L, (totalSeconds * 1000.0).toLong())
    var conflict = ""
    var conflictCode = "EXPORT_IN_PROGRESS"
    var conflictDiagnostic: String? = null
    val task = synchronized(stateLock) {
      pruneFinishedExportTasks()
      val uriSnapshot = assetUris.toMap()
      when {
        initializing -> {
          conflict = "应用正在准备，请稍后再试。"
          null
        }
        uriSnapshot.isEmpty() -> {
          conflictCode = "NOT_AUTHORIZED"
          conflict = "请先在“素材”页选择素材包。"
          null
        }
        hasActiveExport() -> {
          conflict = "导出尚未结束或成片尚未保存，请先完成当前导出。"
          null
        }
        hasActivePreview() -> {
          conflict = "预览尚未结束，请先结束预览再导出。"
          null
        }
        else -> {
          val missing = firstMissingAsset(plan, uriSnapshot)
          if (missing != null) {
            conflictCode = "NOT_FOUND"
            conflict = "部分素材已无法使用，请重新选择素材包后再导出。"
            conflictDiagnostic = "missing=$missing"
            return@synchronized null
          }
          val hex = randomHex(16)
          val taskId = "task_$hex"
          ExportTask(
            taskId = taskId,
            hex = hex,
            projectId = projectId,
            projectRevision = projectRevision,
            assetUriSnapshot = uriSnapshot,
            width = width,
            height = height,
            initialTotalMs = initialTotalMs,
            outputFile = File(cacheDirectory, "$taskId.mp4"),
          ).also { exportTasks[taskId] = it }
        }
      }
    }
    if (task == null) {
      reply(callback, failJson(conflictCode, conflict, conflictDiagnostic))
      return
    }
    reply(callback, okJson(exportSnapshotJson(task)))
    mainHandler.post { startExportOnMain(appContext, task, plan) }
  }

  @JvmStatic
  fun resolveVideoEncoding(
    context: Context?,
    widthText: String,
    heightText: String,
    frameRateText: String,
    callback: (String) -> Unit,
  ) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val width = widthText.toIntOrNull()
    val height = heightText.toIntOrNull()
    val frameRate = frameRateText.toIntOrNull()
    if (
      width == null ||
      height == null ||
      frameRate == null ||
      width !in 2..8192 ||
      height !in 2..8192 ||
      frameRate !in 1..240
    ) {
      reply(callback, failJson("INVALID_INPUT", "导出设置暂时无法使用，请重新检查后再试。", null))
      return
    }
    worker.execute {
      try {
        val resolved = TeyvatVideoEncoderSupport.resolve(width, height, frameRate)
        reply(
          callback,
          okJson(
            JSONObject()
              .put("width", resolved.width)
              .put("height", resolved.height)
              .put("encoderName", resolved.encoderName),
          ),
        )
      } catch (error: Throwable) {
        val reason = error.message?.takeIf { it.isNotBlank() }
        val diagnostic = error.javaClass.simpleName + if (reason == null) "" else ": $reason"
        reply(
          callback,
          failJson("UNSUPPORTED", "当前设备暂不支持导出视频，请更新系统或更换设备后重试。", diagnostic),
        )
      }
    }
  }

  private fun firstMissingAsset(plan: JSONObject, assetUriSnapshot: Map<String, Uri>): String? {
    val sections = plan.optJSONArray("sections")
    if (sections != null) {
      for (sectionIndex in 0 until sections.length()) {
        val section = sections.optJSONObject(sectionIndex) ?: continue
        val introId = if (section.isNull("introAssetId")) null else section.optString("introAssetId", "")
        if (!introId.isNullOrEmpty() && !assetUriSnapshot.containsKey(introId)) return introId
        val batches = section.optJSONArray("batches") ?: continue
        for (batchIndex in 0 until batches.length()) {
          val batch = batches.optJSONObject(batchIndex) ?: continue
          val clipId = batch.optString("clipAssetId", "")
          if (clipId.isNotEmpty() && !assetUriSnapshot.containsKey(clipId)) return clipId
          val voiceId = if (batch.isNull("voiceAssetId")) null else batch.optString("voiceAssetId", "")
          if (!voiceId.isNullOrEmpty() && !assetUriSnapshot.containsKey(voiceId)) return voiceId
        }
      }
    }
    val bgm = plan.optJSONObject("bgm")
    if (bgm != null) {
      val bgmId = if (bgm.isNull("assetId")) null else bgm.optString("assetId", "")
      if (!bgmId.isNullOrEmpty() && !assetUriSnapshot.containsKey(bgmId)) return bgmId
    }
    return null
  }

  private fun hasActivePreview(): Boolean =
    previewTasks.values.any { !it.released && it.status != "failed" }

  private fun hasActiveExport(): Boolean =
    exportTasks.values.any {
      it.status == "queued" ||
        it.status == "running" ||
        (it.status == "completed" && (it.phase == "saving" || it.exported == null))
    }

  private fun pruneFinishedPreviewTasks() {
    val finishedIds = previewTasks.entries
      .filter {
        it.value.released || it.value.status == "failed"
      }
      .map { it.key }
    for (taskId in finishedIds) previewTasks.remove(taskId)
  }

  private fun pruneFinishedExportTasks() {
    val finishedIds = exportTasks.entries
      .filter {
        it.value.status == "cancelled" ||
          it.value.status == "failed" ||
          (it.value.status == "completed" && it.value.exported != null)
      }
      .map { it.key }
    for (taskId in finishedIds) exportTasks.remove(taskId)
  }

  private fun startExportOnMain(context: Context, task: ExportTask, plan: JSONObject) {
    if (task.cancelled || task.status == "cancelled") return
    val listener = object : TeyvatExportEngine.Listener {
      override fun onStarted() {
        if (task.cancelled || task.status == "cancelled") {
          task.engine?.cancel()
          return
        }
        task.status = "running"
        task.phase = "rendering"
      }

      override fun onCompleted(renderedDurationMs: Long) {
        if (task.cancelled || task.status == "cancelled") {
          task.outputFile.delete()
          return
        }
        if (!task.outputFile.isFile || task.outputFile.length() <= 0L) {
          task.error = ErrorInfo("IO_FAILED", "成片未能成功生成，请重试。", null)
          task.status = "failed"
          task.phase = "done"
          task.engine = null
          task.outputFile.delete()
          return
        }
        task.renderedDurationMs = renderedDurationMs
        task.total = max(1L, renderedDurationMs)
        task.completed = task.total
        task.percent = 100
        task.phase = "done"
        task.status = "completed"
        task.engine = null
      }

      override fun onFailed(code: String, message: String, diagnostic: String) {
        if (task.cancelled || task.status == "cancelled" || code == "CANCELLED") {
          if (task.status != "completed") {
            task.status = "cancelled"
            task.phase = "preparing"
          }
          task.outputFile.delete()
          task.engine = null
          return
        }
        task.error = ErrorInfo(
          code = "EXPORT_FAILED",
          message = message,
          diagnostic = sanitizeDiagnostic(diagnostic),
        )
        task.status = "failed"
        task.phase = "done"
        task.engine = null
        task.outputFile.delete()
      }
    }
    val engine = TeyvatExportEngine(
      context = context,
      plan = plan,
      resolveUri = { assetId -> task.assetUriSnapshot[assetId] },
      outputFile = task.outputFile,
      listener = listener,
    )
    task.engine = engine
    task.status = "running"
    task.phase = "preparing"
    engine.start()
    scheduleExportProgress(task)
  }

  private fun scheduleExportProgress(task: ExportTask) {
    val runnable = object : Runnable {
      override fun run() {
        if (task.status != "running") return
        val engine = task.engine
        if (engine != null) {
          val measured = engine.progressPercent()
          task.percent = max(task.percent, min(99, measured))
          task.completed = task.total * task.percent / 100L
        }
        mainHandler.postDelayed(this, 350L)
      }
    }
    mainHandler.postDelayed(runnable, 200L)
  }

  @JvmStatic
  fun getExportTask(taskId: String, callback: (String) -> Unit) {
    val task = exportTasks[taskId]
    if (task == null) {
      reply(callback, failJson("NOT_FOUND", "当前导出已结束，请重新导出。", null))
      return
    }
    reply(callback, okJson(exportSnapshotJson(task)))
  }

  @JvmStatic
  fun cancelExport(taskId: String, callback: (String) -> Unit) {
    val task = exportTasks[taskId]
    if (task == null) {
      reply(callback, failJson("NOT_FOUND", "当前导出已结束，请重新导出。", null))
      return
    }
    mainHandler.post {
      if (task.status == "queued" || task.status == "running") {
        task.cancelled = true
        task.status = "cancelled"
        task.phase = "preparing"
        task.percent = 0
        task.completed = 0L
        task.error = null
        task.engine?.cancel()
        task.engine = null
        task.outputFile.delete()
      }
      callback(okJson(exportSnapshotJson(task)))
    }
  }

  @JvmStatic
  fun saveExportResult(context: Context?, taskId: String, callback: (String) -> Unit) {
    if (context == null) {
      reply(callback, failJson("UNKNOWN", "应用暂时无法完成操作，请重新打开后再试。", null))
      return
    }
    val task = exportTasks[taskId]
    if (task == null) {
      reply(callback, failJson("NOT_FOUND", "当前导出已结束，请重新导出。", null))
      return
    }
    val appContext = context.applicationContext
    worker.execute {
      val saved = persistToGallery(appContext, task)
      mainHandler.post { callback(saved) }
    }
  }

  private fun persistToGallery(context: Context, task: ExportTask): String =
    synchronized(task.saveLock) {
      if (task.exported == null && task.status == "completed") task.phase = "saving"
      persistToGalleryLocked(context, task)
    }

  private fun persistToGalleryLocked(context: Context, task: ExportTask): String {
    if (task.exported != null) {
      task.phase = "done"
      return okJson(exportSnapshotJson(task))
    }
    if (task.status != "completed" || task.renderedDurationMs <= 0L) {
      task.phase = "done"
      return failJson("INVALID_INPUT", "成片还没有生成完成，请稍后再保存。", null)
    }
    if (!task.outputFile.isFile) {
      task.phase = "done"
      return failJson("IO_FAILED", "成片暂时无法使用，请重新导出。", null)
    }
    val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())
    val displayName = "TeyvatReel-$stamp-${task.hex.take(4)}.mp4"
    val resolver = context.contentResolver
    val values = ContentValues().apply {
      put(MediaStore.Video.Media.DISPLAY_NAME, displayName)
      put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
      put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/TeyvatReel")
      put(MediaStore.Video.Media.IS_PENDING, 1)
    }
    var inserted: Uri? = null
    try {
      inserted = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)
        ?: return failJson("IO_FAILED", "无法保存成片，请重试。", null).also { task.phase = "done" }
      val output = resolver.openOutputStream(inserted)
        ?: return failJson("IO_FAILED", "无法保存到系统相册，请重试。", null).also {
          task.phase = "done"
          try {
            resolver.delete(inserted, null, null)
          } catch (_: Throwable) {}
        }
      output.use { sink ->
        FileInputStream(task.outputFile).use { source -> source.copyTo(sink) }
      }
      val finished = ContentValues().apply {
        put(MediaStore.Video.Media.IS_PENDING, 0)
      }
      resolver.update(inserted, finished, null, null)
      task.exported = ExportedFileInfo(
        fileName = displayName,
        width = task.width,
        height = task.height,
        durationMs = task.renderedDurationMs,
        displayLocation = "Movies/TeyvatReel",
      )
      task.phase = "done"
      try {
        task.outputFile.delete()
      } catch (_: Throwable) {
        // 相册写入已成功；遗留临时文件会在下次启动时统一清理。
      }
      return okJson(exportSnapshotJson(task))
    } catch (error: Throwable) {
      task.phase = "done"
      try {
        inserted?.let { resolver.delete(it, null, null) }
      } catch (_: Throwable) {}
      return failJson(
        "IO_FAILED",
        "保存到相册失败，请重试。",
        error.javaClass.simpleName + ": " + (error.message ?: ""),
      )
    }
  }

  private fun errorJson(error: ErrorInfo): JSONObject {
    val json = JSONObject().put("code", error.code).put("message", error.message)
    if (!error.diagnostic.isNullOrEmpty()) json.put("diagnostic", error.diagnostic)
    return json
  }

  private fun exportSnapshotJson(task: ExportTask): JSONObject {
    val progress = JSONObject()
      .put("phase", task.phase)
      .put("completed", task.completed)
      .put("total", task.total)
      .put("percent", task.percent)
    val artifact = if (
      task.status == "completed" &&
      task.renderedDurationMs > 0L &&
      task.exported == null
    ) {
      JSONObject()
        .put("fileName", task.outputFile.name)
        .put("mimeType", "video/mp4")
        .put("width", task.width)
        .put("height", task.height)
        .put("durationMs", task.renderedDurationMs)
    } else {
      JSONObject.NULL
    }
    val exported = task.exported?.let {
      JSONObject()
        .put("fileName", it.fileName)
        .put("width", it.width)
        .put("height", it.height)
        .put("durationMs", it.durationMs)
        .put("displayLocation", it.displayLocation)
    } ?: JSONObject.NULL
    val error = task.error?.let { errorJson(it) } ?: JSONObject.NULL
    return JSONObject()
      .put("taskId", task.taskId)
      .put("projectId", task.projectId)
      .put("projectRevision", task.projectRevision)
      .put("status", task.status)
      .put("progress", progress)
      .put("artifact", artifact)
      .put("exportedFile", exported)
      .put("error", error)
  }
}
