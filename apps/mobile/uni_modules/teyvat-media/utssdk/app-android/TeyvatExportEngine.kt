package uts.sdk.modules.teyvatMedia

import android.content.Context
import android.media.MediaCodecInfo
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MimeTypes
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import org.json.JSONObject
import java.io.File

/** 只管理导出任务生命周期；Composition 构建见 TeyvatCompositionBuilder。 */
class TeyvatExportEngine(
  private val context: Context,
  private val plan: JSONObject,
  private val resolveUri: (String) -> Uri?,
  private val outputFile: File,
  private val listener: Listener,
) {
  interface Listener {
    fun onStarted()
    fun onCompleted(renderedDurationMs: Long)
    fun onFailed(code: String, message: String, diagnostic: String)
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val stateLock = Any()

  @Volatile
  private var transformer: Transformer? = null

  @Volatile
  private var buildResult: TeyvatCompositionBuilder.BuildResult? = null

  @Volatile
  private var cancelled = false

  @Volatile
  var renderedDurationMs: Long = 0L
    private set

  fun start() {
    val thread = Thread({
      try {
        val built = TeyvatCompositionBuilder(context, plan, resolveUri).build()
        renderedDurationMs = built.durationMs
        mainHandler.post {
          if (cancelled) {
            built.release()
            listener.onFailed("CANCELLED", "已取消导出。", "")
            return@post
          }
          buildResult = built
          startTransformer(built)
        }
      } catch (error: Throwable) {
        mainHandler.post {
          if (cancelled) {
            listener.onFailed("CANCELLED", "已取消导出。", "")
          } else {
            listener.onFailed(
              "EXPORT_FAILED",
              "暂时无法生成成片，请重试。",
              error.javaClass.simpleName,
            )
          }
        }
      }
    }, "teyvat-render-prepare")
    thread.isDaemon = true
    thread.start()
  }

  private fun startTransformer(built: TeyvatCompositionBuilder.BuildResult) {
    try {
      val encoderFactoryBuilder = DefaultEncoderFactory.Builder(context)
        .setEnableFormatFallback(false)
      val videoSettings = VideoEncoderSettings.Builder()
        .setEncodingProfileLevel(
          MediaCodecInfo.CodecProfileLevel.AVCProfileHigh,
          h264Level(plan.optString("h264Codec", "")),
        )
      val bitrate = plan.optInt("videoBitrate", 0)
      if (bitrate > 0) {
        videoSettings.setBitrate(bitrate)
      }
      encoderFactoryBuilder.setRequestedVideoEncoderSettings(videoSettings.build())
      encoderFactoryBuilder.setRequestedAudioEncoderSettings(
        AudioEncoderSettings.Builder()
          .setProfile(MediaCodecInfo.CodecProfileLevel.AACObjectLC)
          .setBitrate(192_000)
          .build(),
      )
      val builtTransformer = Transformer.Builder(context)
        .setVideoMimeType(MimeTypes.VIDEO_H264)
        .setAudioMimeType(MimeTypes.AUDIO_AAC)
        .setEncoderFactory(encoderFactoryBuilder.build())
        .addListener(
          object : Transformer.Listener {
            override fun onCompleted(composition: Composition, exportResult: ExportResult) {
              releaseBuild()
              listener.onCompleted(renderedDurationMs)
            }

            override fun onError(
              composition: Composition,
              exportResult: ExportResult,
              exportException: ExportException,
            ) {
              releaseBuild()
              if (cancelled) {
                listener.onFailed("CANCELLED", "已取消导出。", "")
                return
              }
              listener.onFailed(
                "EXPORT_FAILED",
                "成片生成失败，请检查素材后再试。",
                exportException.errorCodeName,
              )
            }
          },
        )
        .build()
      synchronized(stateLock) {
        transformer = builtTransformer
      }
      listener.onStarted()
      builtTransformer.start(built.composition, outputFile.absolutePath)
    } catch (error: Throwable) {
      releaseBuild()
      listener.onFailed(
        "EXPORT_FAILED",
        "无法开始导出，请稍后重试。",
        error.javaClass.simpleName,
      )
    }
  }

  private fun h264Level(codec: String): Int {
    val match = Regex("^(?:avc1|avc3)\\.6400([0-9A-Fa-f]{2})$").matchEntire(codec)
      ?: throw IllegalArgumentException("H.264 编码器标识无效：$codec")
    return when (match.groupValues[1].toInt(16)) {
      0x1f -> MediaCodecInfo.CodecProfileLevel.AVCLevel31
      0x28 -> MediaCodecInfo.CodecProfileLevel.AVCLevel4
      0x2a -> MediaCodecInfo.CodecProfileLevel.AVCLevel42
      0x33 -> MediaCodecInfo.CodecProfileLevel.AVCLevel51
      0x34 -> MediaCodecInfo.CodecProfileLevel.AVCLevel52
      else -> throw IllegalArgumentException("不支持的 H.264 level：$codec")
    }
  }

  fun progressPercent(): Int {
    val current = transformer ?: return 0
    return try {
      val holder = ProgressHolder()
      val state = current.getProgress(holder)
      if (state == Transformer.PROGRESS_STATE_AVAILABLE) holder.progress.coerceIn(0, 100) else 0
    } catch (_: Throwable) {
      0
    }
  }

  fun cancel() {
    cancelled = true
    val current = synchronized(stateLock) { transformer }
    try {
      current?.cancel()
    } catch (_: Throwable) {
      // 任务状态由桥接层维护；取消失败仍须结束任务。
    }
    if (current == null) releaseBuild()
  }

  fun release() {
    cancel()
  }

  private fun releaseBuild() {
    val built = buildResult
    buildResult = null
    try {
      built?.release()
    } catch (_: Throwable) {
      // 资源释放失败不能覆盖渲染结果。
    }
  }
}
