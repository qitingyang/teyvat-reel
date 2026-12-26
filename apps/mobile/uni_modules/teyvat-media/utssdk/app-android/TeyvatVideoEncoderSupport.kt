package uts.sdk.modules.teyvatMedia

import androidx.media3.common.MimeTypes
import androidx.media3.transformer.EncoderSelector
import androidx.media3.transformer.EncoderUtil
import kotlin.math.max
import kotlin.math.roundToInt

internal object TeyvatVideoEncoderSupport {
  data class Result(val width: Int, val height: Int, val encoderName: String)

  private val scaleFactors = doubleArrayOf(
    1.0,
    0.95,
    0.9,
    0.85,
    0.8,
    0.75,
    0.6666667,
    0.6,
    0.55,
    0.5,
    0.4,
    0.33333334,
    0.25,
  )

  fun resolve(width: Int, height: Int, frameRate: Int): Result {
    val encoders = EncoderSelector.DEFAULT.selectEncoderInfos(MimeTypes.VIDEO_H264)
    for (index in 0 until encoders.size) {
      val encoder = encoders.get(index)
      val capabilities = try {
        encoder.getCapabilitiesForType(MimeTypes.VIDEO_H264).videoCapabilities
      } catch (_: Throwable) {
        continue
      } ?: continue
      for (scale in scaleFactors) {
        val requestedWidth = max(2, (width * scale).roundToInt())
        val requestedHeight = max(2, (height * scale).roundToInt())
        val supported = try {
          EncoderUtil.getSupportedResolution(
            encoder,
            MimeTypes.VIDEO_H264,
            requestedWidth,
            requestedHeight,
          )
        } catch (_: Throwable) {
          continue
        } ?: continue
        if (supported.width < 2 || supported.height < 2) continue
        val supportedRate = try {
          capabilities.areSizeAndRateSupported(
            supported.width,
            supported.height,
            frameRate.toDouble(),
          )
        } catch (_: Throwable) {
          false
        }
        if (!supportedRate) continue
        return Result(
          width = supported.width,
          height = supported.height,
          encoderName = encoder.name,
        )
      }
    }
    throw IllegalStateException("没有支持目标规格与帧率的 H.264 编码器。")
  }
}
