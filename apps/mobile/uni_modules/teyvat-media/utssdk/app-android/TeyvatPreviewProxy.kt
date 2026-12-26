package uts.sdk.modules.teyvatMedia

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import androidx.documentfile.provider.DocumentFile
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Clock
import androidx.media3.effect.Presentation
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.Transformer
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.max
import kotlin.math.roundToInt

/** 4K60 元素素材仅用于转场；预览使用缓存代理，素材包保持只读。 */
internal object TeyvatPreviewProxy {
  private const val CACHE_DIRECTORY = "teyvat-preview-proxies"
  private const val CACHE_VERSION = "v1"
  private const val MAX_EDGE = 1280
  private const val TARGET_FPS = 30
  private const val TIMEOUT_SECONDS = 120L

  private val cacheLock = Any()
  private val proxyThread by lazy {
    HandlerThread("TeyvatPreviewProxy").apply { start() }
  }
  private val proxyHandler by lazy { Handler(proxyThread.looper) }

  private data class VideoInfo(
    val width: Int,
    val height: Int,
    val frameRate: Double,
  )

  fun prepare(
    context: Context,
    plan: JSONObject,
    assetUris: Map<String, Uri>,
    isCancelled: () -> Boolean,
  ): Map<String, Uri> {
    val sections = plan.optJSONArray("sections") ?: return emptyMap()
    val introIds = LinkedHashSet<String>()
    for (index in 0 until sections.length()) {
      val section = sections.optJSONObject(index) ?: continue
      val assetId = section.optString("introAssetId", "").trim()
      if (assetId.isNotEmpty()) introIds.add(assetId)
    }
    if (introIds.isEmpty()) return emptyMap()

    val appContext = context.applicationContext
    val proxies = LinkedHashMap<String, Uri>()
    for (assetId in introIds) {
      if (isCancelled()) return emptyMap()
      val sourceUri = assetUris[assetId] ?: continue
      val target = cacheFile(appContext, assetId, sourceUri)
      if (target.isFile && target.length() >= MIN_PROXY_BYTES) {
        proxies[assetId] = Uri.fromFile(target)
        continue
      }
      val info = readVideoInfo(appContext, sourceUri) ?: continue
      if (!needsProxy(info)) continue
      transcode(appContext, sourceUri, target, info, isCancelled)
      if (isCancelled()) return emptyMap()
      proxies[assetId] = Uri.fromFile(target)
    }
    return proxies
  }

  private fun needsProxy(info: VideoInfo): Boolean =
    max(info.width, info.height) >= 2560 ||
      info.frameRate >= 40.0 && max(info.width, info.height) >= 1440

  private fun cacheFile(context: Context, assetId: String, sourceUri: Uri): File {
    val directory = File(context.cacheDir, CACHE_DIRECTORY)
    if (!directory.exists() && !directory.mkdirs()) {
      throw IOException("无法创建预览代理缓存目录")
    }
    val document = DocumentFile.fromSingleUri(context, sourceUri)
    val signature = listOf(
      CACHE_VERSION,
      assetId,
      sourceUri.toString(),
      document?.length()?.toString() ?: "0",
      document?.lastModified()?.toString() ?: "0",
    ).joinToString("|")
    val key = UUID.nameUUIDFromBytes(signature.toByteArray(Charsets.UTF_8)).toString()
    return File(directory, "$key.mp4")
  }

  private fun transcode(
    context: Context,
    sourceUri: Uri,
    target: File,
    info: VideoInfo,
    isCancelled: () -> Boolean,
  ) {
    synchronized(cacheLock) {
      if (target.isFile && target.length() >= MIN_PROXY_BYTES) return
      if (isCancelled()) throw IOException("预览已取消")
      val directory = target.parentFile ?: throw IOException("预览代理目录无效")
      if (!directory.exists() && !directory.mkdirs()) {
        throw IOException("无法创建预览代理目录")
      }
      cleanupPartFiles(directory)
      val partial = File(directory, "${target.nameWithoutExtension}-${UUID.randomUUID()}.part")
      val (width, height) = proxySize(info)
      val latch = CountDownLatch(1)
      val failure = AtomicReference<Throwable?>()
      val transformer = AtomicReference<Transformer?>()
      proxyHandler.post {
        try {
          val decoderFactory = DefaultDecoderFactory.Builder(context)
            .setEnableDecoderFallback(true)
            .setShouldConfigureOperatingRate(true)
            .build()
          val looper = Looper.myLooper() ?: Looper.getMainLooper()
          val current = Transformer.Builder(context)
            .setLooper(looper)
            .setAssetLoaderFactory(
              DefaultAssetLoaderFactory(
                context,
                decoderFactory,
                Clock.DEFAULT,
                null,
              ),
            )
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .addListener(
              object : Transformer.Listener {
                override fun onCompleted(
                  composition: androidx.media3.transformer.Composition,
                  exportResult: androidx.media3.transformer.ExportResult,
                ) {
                  latch.countDown()
                }

                override fun onError(
                  composition: androidx.media3.transformer.Composition,
                  exportResult: androidx.media3.transformer.ExportResult,
                  exportException: ExportException,
                ) {
                  failure.set(exportException)
                  latch.countDown()
                }
              },
            )
            .build()
          transformer.set(current)
          val presentation = Presentation.createForWidthAndHeight(
            width,
            height,
            Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP,
          )
          val item = EditedMediaItem.Builder(MediaItem.fromUri(sourceUri))
            .setRemoveAudio(true)
            .setFrameRate(TARGET_FPS)
            .setEffects(Effects(emptyList(), listOf(presentation)))
            .build()
          current.start(item, partial.absolutePath)
        } catch (error: Throwable) {
          failure.set(error)
          latch.countDown()
        }
      }
      val completed = try {
        latch.await(TIMEOUT_SECONDS, TimeUnit.SECONDS)
      } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        failure.set(error)
        false
      }
      if (!completed) {
        proxyHandler.post { transformer.get()?.cancel() }
        partial.delete()
        throw IOException("生成预览代理超时")
      }
      failure.get()?.let { error ->
        partial.delete()
        throw IOException("无法生成移动端预览代理", error)
      }
      if (!partial.isFile || partial.length() < MIN_PROXY_BYTES) {
        partial.delete()
        throw IOException("预览代理生成结果无效")
      }
      if (target.exists()) target.delete()
      if (!partial.renameTo(target)) {
        if (!partial.copyTo(target, overwrite = true).isFile) {
          partial.delete()
          target.delete()
          throw IOException("无法保存预览代理")
        }
        partial.delete()
      }
      val resultInfo = readVideoInfo(context, Uri.fromFile(target))
      if (resultInfo == null || resultInfo.width <= 0 || resultInfo.height <= 0) {
        target.delete()
        throw IOException("预览代理无法读取")
      }
    }
  }

  private fun proxySize(info: VideoInfo): Pair<Int, Int> {
    val longest = max(1, max(info.width, info.height))
    val scale = minOf(1.0, MAX_EDGE.toDouble() / longest)
    val width = even(max(2, (info.width * scale).roundToInt()))
    val height = even(max(2, (info.height * scale).roundToInt()))
    return width to height
  }

  private fun even(value: Int): Int = value - value % 2

  private fun readVideoInfo(context: Context, uri: Uri): VideoInfo? {
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(context, uri)
      val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
        ?.toIntOrNull() ?: 0
      val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
        ?.toIntOrNull() ?: 0
      val frameRate = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_CAPTURE_FRAMERATE)
        ?.toDoubleOrNull() ?: 0.0
      if (width <= 0 || height <= 0) null else VideoInfo(width, height, frameRate)
    } catch (_: Throwable) {
      null
    } finally {
      try {
        retriever.release()
      } catch (_: Throwable) {}
    }
  }

  private fun cleanupPartFiles(directory: File) {
    try {
      val cutoff = System.currentTimeMillis() - TimeUnit.HOURS.toMillis(1)
      directory.listFiles()
        ?.filter { it.isFile && it.name.endsWith(".part") && it.lastModified() < cutoff }
        ?.forEach { it.delete() }
    } catch (_: Throwable) {
      // 清理失败不阻塞本次生成。
    }
  }

  private const val MIN_PROXY_BYTES = 1024L
}
