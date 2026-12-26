package uts.sdk.modules.teyvatMedia

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.PorterDuff
import android.graphics.RectF
import android.graphics.Typeface
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.opengl.GLES20
import android.util.Rational
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.OverlaySettings
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.VideoCompositorSettings
import androidx.media3.common.audio.DefaultGainProvider
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.util.GlProgram
import androidx.media3.common.util.GlUtil
import androidx.media3.common.util.Size
import androidx.media3.effect.BaseGlShaderProgram
import androidx.media3.effect.CanvasOverlay
import androidx.media3.effect.GlEffect
import androidx.media3.effect.GlShaderProgram
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.VideoFrameAggregationParameters
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** 预览与导出共用同一 Composition；临时位图由 BuildResult.release() 回收。 */
class TeyvatCompositionBuilder(
  private val context: Context,
  private val planJson: JSONObject,
  private val resolveUri: (String) -> Uri?,
  private val deferEndFrames: Boolean = false,
) {
  class BuildResult(
    val composition: Composition,
    val durationMs: Long,
    private val close: () -> Unit,
  ) {
    private val released = AtomicBoolean(false)

    fun release() {
      if (!released.compareAndSet(false, true)) return
      close()
    }
  }

  private data class FrameRect(
    val x: Float,
    val y: Float,
    val width: Float,
    val height: Float,
  ) {
    fun asRectF(): RectF = RectF(x, y, x + width, y + height)
  }

  private data class CardCrop(
    val x: Double,
    val y: Double,
    val width: Double,
    val height: Double,
  )

  private data class Cell(
    val index: Int,
    val cardFile: String?,
    val cardSourceFile: String?,
    val cardCrop: CardCrop?,
    val rect: FrameRect,
  )

  private data class Batch(
    val clipAssetId: String,
    val voiceAssetId: String?,
    val start: Double,
    val duration: Double,
    val clipDuration: Double,
    val voiceDuration: Double?,
    val cellIndices: List<Int>,
  )

  private data class Section(
    val start: Double,
    val end: Double,
    val duration: Double,
    val introAssetId: String?,
    val introDuration: Double,
    val wallRect: FrameRect,
    val cells: List<Cell>,
    val batches: List<Batch>,
    val batchesByCell: Map<Int, Batch>,
  )

  private data class Opening(
    val start: Double,
    val duration: Double,
    val entrance: Double,
    val cellStarts: List<Double>,
    val wallRect: FrameRect,
    val cells: List<Cell>,
  )

  private data class ProgressSegment(
    val element: String?,
    val start: Double,
    val end: Double,
  )

  private data class Bgm(
    val assetId: String,
    val start: Double,
    val duration: Double,
    val sourceDuration: Double,
    val fadeOutSeconds: Double,
    val gainDb: Double,
  )

  private data class Plan(
    val width: Int,
    val height: Int,
    val fps: Int,
    val totalDuration: Double,
    val frameContent: FrameRect,
    val frameBand: FrameRect?,
    val progressSegments: List<ProgressSegment>,
    val opening: Opening?,
    val sections: List<Section>,
    val bgm: Bgm?,
  )

  private enum class InputKind {
    CLOCK,
    VIDEO,
  }

  private data class VideoWindow(
    val startUs: Long,
    val endUs: Long,
    val positions: FloatArray,
    val texCoords: FloatArray,
    val fullScreen: Boolean,
  )

  private data class CellBackground(
    val startUs: Long,
    val introEndUs: Long,
    val endUs: Long,
    val positions: FloatArray,
    val zeroTexCoords: FloatArray,
  )

  private data class InputInfo(
    val kind: InputKind,
    val windows: List<VideoWindow>,
  )

  private data class BuiltVideo(
    val sequence: EditedMediaItemSequence,
    val input: InputInfo,
  )

  private inner class EndFrameStore(plan: Plan) {
    private val lock = Any()
    private val targetWidth = max(
      1,
      min(
        720,
        (plan.sections.flatMap { it.cells }.maxOfOrNull { it.rect.width } ?: 640f).roundToInt(),
      ),
    )
    private val requests = LinkedHashMap<String, Double>()
    private val failed = HashSet<String>()
    private val pending = HashSet<String>()
    private val cache = object : LinkedHashMap<String, Bitmap?>(16, 0.75f, true) {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap?>?): Boolean =
        size > MAX_END_FRAME_CACHE
    }
    private val executor: ExecutorService? = if (deferEndFrames) {
      Executors.newFixedThreadPool(END_FRAME_THREADS) { runnable ->
        Thread(runnable, "teyvat-end-frame").apply { isDaemon = true }
      }
    } else {
      null
    }

    @Volatile
    private var closed = false

    init {
      for (section in plan.sections) {
        for (batch in section.batches) {
          if (batch.clipAssetId.isEmpty() || batch.clipDuration <= 0.0) continue
          if (!requests.containsKey(batch.clipAssetId)) {
            val seekSeconds = max(0.0, batch.clipDuration - END_FRAME_SEEK_MARGIN_SECONDS)
            requests[batch.clipAssetId] = seekSeconds
          }
        }
      }
    }

    fun get(assetId: String): Bitmap? {
      synchronized(lock) {
        if (closed) return null
        if (cache.containsKey(assetId)) return cache[assetId]
        if (assetId in failed) return null
        val seekSeconds = requests[assetId] ?: return null
        if (deferEndFrames) {
          scheduleLocked(assetId, seekSeconds)
          return null
        }
        val bitmap = extractEndFrame(assetId, seekSeconds, targetWidth)
        if (closed) return null
        if (bitmap != null) {
          cache[assetId] = bitmap
        } else {
          failed.add(assetId)
        }
        return bitmap
      }
    }

    /** 在片段结束前预热末帧；导出时由 get() 同步提取，无需预热。 */
    fun prefetch(assetId: String) {
      if (!deferEndFrames) return
      synchronized(lock) {
        if (closed || cache.containsKey(assetId) || assetId in failed || assetId in pending) return
        val seekSeconds = requests[assetId] ?: return
        scheduleLocked(assetId, seekSeconds)
      }
    }

    private fun scheduleLocked(assetId: String, seekSeconds: Double) {
      val pool = executor ?: return
      if (!pending.add(assetId)) return
      try {
        pool.execute {
          val bitmap = try {
            extractEndFrame(assetId, seekSeconds, targetWidth)
          } catch (_: Throwable) {
            null
          }
          synchronized(lock) {
            pending.remove(assetId)
            if (!closed) {
              if (bitmap != null) {
                cache[assetId] = bitmap
              } else {
                failed.add(assetId)
              }
            }
          }
        }
      } catch (_: Throwable) {
        pending.remove(assetId)
      }
    }

    fun release() {
      executor?.shutdownNow()
      synchronized(lock) {
        if (closed) return
        closed = true
        cache.clear()
        pending.clear()
        failed.clear()
      }
    }
  }

  private val cardNamePattern = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$")
  private val imageExtensions = setOf("png", "jpg", "jpeg", "webp")

  fun build(): BuildResult {
    val plan = parsePlan(planJson)
    if (plan.sections.isEmpty() && plan.opening == null) {
      throw IllegalArgumentException("成片计划没有可渲染的时间线")
    }
    val workDirectory = File(context.cacheDir, "teyvat-render/" + randomToken())
    if (!workDirectory.exists() && !workDirectory.mkdirs()) {
      throw IllegalStateException("无法创建渲染临时目录")
    }
    val cards = LinkedHashMap<String, Bitmap?>()
    val endFrames = EndFrameStore(plan)
    val overlay = PlanOverlay(
      plan = plan,
      cards = cards,
      endFrame = { endFrames.get(it) },
      prefetchEndFrame = { endFrames.prefetch(it) },
    )
    try {
      loadCards(plan, cards)
      val clockVideo = buildClock(plan, workDirectory)
      val mainVideo = buildVideo(plan)
      val videoInputs = ArrayList<InputInfo>()
      videoInputs.add(clockVideo.input)
      if (mainVideo != null) videoInputs.add(mainVideo.input)
      val sequences = ArrayList<EditedMediaItemSequence>()
      sequences.add(clockVideo.sequence)
      if (mainVideo != null) sequences.add(mainVideo.sequence)
      buildVoice(plan)?.let { sequences.add(it) }
      buildBgm(plan)?.let { sequences.add(it) }
      val compositor = PlanVideoCompositorSettings(plan.width, plan.height, videoInputs)
      val cellBackgrounds = plan.sections.map { section ->
        val positions = gridPositions(section.cells.map { it.rect }, plan.width, plan.height)
        CellBackground(
          startUs = secondsToUs(section.start),
          introEndUs = secondsToUs(section.start + section.introDuration),
          endUs = secondsToUs(section.end),
          positions = positions,
          zeroTexCoords = FloatArray(positions.size),
        )
      }
      val effects = Effects(
        emptyList(),
        listOf(
          BatchGridEffect(cellBackgrounds, mainVideo?.input?.windows ?: emptyList()),
          OverlayEffect(listOf(overlay)),
        ),
      )
      val composition = Composition.Builder(sequences)
        .setVideoCompositorSettings(compositor)
        .setVideoFrameAggregationParameters(
          VideoFrameAggregationParameters.Builder()
            .setFrameRate(Rational(plan.fps, 1))
            .build(),
        )
        .setEffects(effects)
        .build()
      return BuildResult(
        composition = composition,
        durationMs = max(1L, (plan.totalDuration * 1000.0).roundToLong()),
        close = {
          releaseBitmaps(cards)
          endFrames.release()
          try {
            overlay.release()
          } catch (_: Throwable) {
            // 合成器退出时会自行释放；这里只做兜底。
          }
          deleteRecursively(workDirectory)
        },
      )
    } catch (error: Throwable) {
      releaseBitmaps(cards)
      endFrames.release()
      deleteRecursively(workDirectory)
      throw error
    }
  }

  private fun parsePlan(json: JSONObject): Plan {
    val width = json.optInt("width", 0)
    val height = json.optInt("height", 0)
    val fps = json.optInt("fps", 0)
    val totalDuration = finite(json.optDouble("totalDuration", 0.0), 0.0)
    if (width <= 0 || height <= 0) throw IllegalArgumentException("成片计划缺少画面尺寸")
    if (fps <= 0) throw IllegalArgumentException("成片计划缺少帧率")
    if (totalDuration <= 0.0) throw IllegalArgumentException("成片计划缺少总时长")
    val frame = json.optJSONObject("frame") ?: throw IllegalArgumentException("成片计划缺少画面区域")
    val content = parseRect(frame.optJSONObject("content"), "画面内容区域")
    val band = if (frame.isNull("band")) null else parseRect(frame.optJSONObject("band"), "进度条区域")
    val progressSegments = parseProgressSegments(json.optJSONArray("progressSegments"))
    val opening = json.optJSONObject("opening")?.let(::parseOpening)
    val sections = ArrayList<Section>()
    val sectionArray = json.optJSONArray("sections") ?: JSONArray()
    for (index in 0 until sectionArray.length()) {
      val value = sectionArray.optJSONObject(index) ?: continue
      sections.add(parseSection(value))
    }
    sections.sortBy { it.start }
    val bgm = json.optJSONObject("bgm")?.let(::parseBgm)
    return Plan(
      width = width,
      height = height,
      fps = fps,
      totalDuration = totalDuration,
      frameContent = content,
      frameBand = band,
      progressSegments = progressSegments,
      opening = opening,
      sections = sections,
      bgm = bgm,
    )
  }

  private fun parseRect(value: JSONObject?, label: String): FrameRect {
    if (value == null) throw IllegalArgumentException("成片计划缺少$label")
    val rect = FrameRect(
      x = finite(value.optDouble("x", 0.0), 0.0).toFloat(),
      y = finite(value.optDouble("y", 0.0), 0.0).toFloat(),
      width = finite(value.optDouble("width", 0.0), 0.0).toFloat(),
      height = finite(value.optDouble("height", 0.0), 0.0).toFloat(),
    )
    if (rect.width <= 0f || rect.height <= 0f) throw IllegalArgumentException("${label}尺寸无效")
    return rect
  }

  private fun parseOpening(value: JSONObject): Opening {
    val starts = ArrayList<Double>()
    val startArray = value.optJSONArray("cellStarts") ?: JSONArray()
    for (index in 0 until startArray.length()) starts.add(finite(startArray.optDouble(index, 0.0), 0.0))
    return Opening(
      start = finite(value.optDouble("start", 0.0), 0.0),
      duration = finite(value.optDouble("duration", 0.0), 0.0),
      entrance = max(0.0, finite(value.optDouble("entrance", 0.0), 0.0)),
      cellStarts = starts,
      wallRect = parseRect(value.optJSONObject("wallRect"), "开场网格区域"),
      cells = parseCells(value.optJSONArray("cells")),
    )
  }

  private fun parseSection(value: JSONObject): Section {
    val batches = ArrayList<Batch>()
    val batchArray = value.optJSONArray("batches") ?: JSONArray()
    for (index in 0 until batchArray.length()) {
      val batch = batchArray.optJSONObject(index) ?: continue
      val indices = ArrayList<Int>()
      val indexArray = batch.optJSONArray("cellIndices") ?: JSONArray()
      for (cellIndex in 0 until indexArray.length()) indices.add(indexArray.optInt(cellIndex, -1))
      batches.add(
        Batch(
          clipAssetId = batch.optString("clipAssetId", ""),
          voiceAssetId = nullableString(batch, "voiceAssetId"),
          start = finite(batch.optDouble("start", 0.0), 0.0),
          duration = max(0.0, finite(batch.optDouble("duration", 0.0), 0.0)),
          clipDuration = max(0.0, finite(batch.optDouble("clipDuration", 0.0), 0.0)),
          voiceDuration = nullableFinite(batch, "voiceDuration"),
          cellIndices = indices.filter { it >= 0 },
        ),
      )
    }
    batches.sortBy { it.start }
    val batchesByCell = HashMap<Int, Batch>()
    for (batch in batches) {
      for (cellIndex in batch.cellIndices) {
        if (!batchesByCell.containsKey(cellIndex)) batchesByCell[cellIndex] = batch
      }
    }
    return Section(
      start = finite(value.optDouble("start", 0.0), 0.0),
      end = finite(value.optDouble("end", 0.0), 0.0),
      duration = max(0.0, finite(value.optDouble("duration", 0.0), 0.0)),
      introAssetId = nullableString(value, "introAssetId"),
      introDuration = max(0.0, finite(value.optDouble("introDuration", 0.0), 0.0)),
      wallRect = parseRect(value.optJSONObject("wallRect"), "分节网格区域"),
      cells = parseCells(value.optJSONArray("cells")),
      batches = batches,
      batchesByCell = batchesByCell,
    )
  }

  private fun parseCells(array: JSONArray?): List<Cell> {
    val result = ArrayList<Cell>()
    if (array == null) return result
    for (index in 0 until array.length()) {
      val value = array.optJSONObject(index) ?: continue
      val crop = value.optJSONObject("cardCrop")?.let {
        CardCrop(
          x = finite(it.optDouble("x", 0.0), 0.0),
          y = finite(it.optDouble("y", 0.0), 0.0),
          width = finite(it.optDouble("width", 0.0), 0.0),
          height = finite(it.optDouble("height", 0.0), 0.0),
        )
      }
      result.add(
        Cell(
          index = value.optInt("index", -1),
          cardFile = nullableString(value, "cardFile"),
          cardSourceFile = nullableString(value, "cardSourceFile"),
          cardCrop = crop,
          rect = parseRect(value.optJSONObject("rect"), "单元格区域"),
        ),
      )
    }
    return result
  }

  private fun parseProgressSegments(array: JSONArray?): List<ProgressSegment> {
    val result = ArrayList<ProgressSegment>()
    if (array == null) return result
    for (index in 0 until array.length()) {
      val value = array.optJSONObject(index) ?: continue
      result.add(
        ProgressSegment(
          element = nullableString(value, "element"),
          start = finite(value.optDouble("start", 0.0), 0.0),
          end = finite(value.optDouble("end", 0.0), 0.0),
        ),
      )
    }
    return result
  }

  private fun parseBgm(value: JSONObject): Bgm = Bgm(
    assetId = value.optString("assetId", ""),
    start = finite(value.optDouble("start", 0.0), 0.0),
    duration = max(0.0, finite(value.optDouble("duration", 0.0), 0.0)),
    sourceDuration = max(0.0, finite(value.optDouble("sourceDuration", 0.0), 0.0)),
    fadeOutSeconds = max(0.0, finite(value.optDouble("fadeOutSeconds", 0.0), 0.0)),
    gainDb = finite(value.optDouble("gainDb", 0.0), 0.0),
  )

  private fun nullableString(value: JSONObject, key: String): String? {
    if (value.isNull(key)) return null
    val text = value.optString(key, "")
    return if (text.isEmpty()) null else text
  }

  private fun nullableFinite(value: JSONObject, key: String): Double? {
    if (value.isNull(key)) return null
    return finite(value.optDouble(key, 0.0), 0.0)
  }

  private fun finite(value: Double, fallback: Double): Double =
    if (value.isFinite()) value else fallback

  private fun buildClock(plan: Plan, workDirectory: File): BuiltVideo {
    val clockFile = File(workDirectory, "clock.png")
    val bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(Color.TRANSPARENT)
    FileOutputStream(clockFile).use { output -> bitmap.compress(Bitmap.CompressFormat.PNG, 100, output) }
    bitmap.recycle()
    val durationUs = secondsToUs(plan.totalDuration)
    val mediaItem = MediaItem.Builder()
      .setUri(Uri.fromFile(clockFile))
      .setImageDurationMs(max(1L, durationUs / 1000L))
      .build()
    val item = EditedMediaItem.Builder(mediaItem)
      .setDurationUs(durationUs)
      .setFrameRate(plan.fps)
      .build()
    return BuiltVideo(
      sequence = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_VIDEO))
        .addItem(item)
        .build(),
      input = InputInfo(InputKind.CLOCK, emptyList()),
    )
  }

  private fun buildVideo(plan: Plan): BuiltVideo? {
    val firstRect = plan.sections.firstOrNull { it.cells.isNotEmpty() }?.cells?.firstOrNull()?.rect
    val sourceWidth = (firstRect?.width ?: (plan.width / 4f)).roundToInt().coerceAtLeast(1)
    val sourceHeight = (firstRect?.height ?: (plan.height / 4f)).roundToInt().coerceAtLeast(1)
    val sourceLeft = (plan.width - sourceWidth) / 2f
    val sourceTop = (plan.height - sourceHeight) / 2f
    val u0 = sourceLeft / plan.width
    val u1 = (sourceLeft + sourceWidth) / plan.width
    val vBottom = 1f - (sourceTop + sourceHeight) / plan.height
    val vTop = 1f - sourceTop / plan.height
    val builder = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_VIDEO))
    val windows = ArrayList<VideoWindow>()
    var cursor = 0L
    var hasItem = false
    for (section in plan.sections) {
      val introId = section.introAssetId
      val introDuration = min(section.introDuration, section.duration)
      if (!introId.isNullOrEmpty() && introDuration > 0.0) {
        val uri = resolveUri(introId) ?: throw MissingAssetException(introId)
        val durationUs = secondsToUs(introDuration)
        if (durationUs > 0L) {
          val gapUs = secondsToUs(section.start) - cursor
          if (gapUs > 1L) {
            builder.addGap(gapUs)
            cursor += gapUs
          }
          builder.addItem(videoItem(uri, durationUs, plan.width.toFloat(), plan.height.toFloat()))
          windows.add(
            VideoWindow(
              cursor,
              cursor + durationUs,
              FULLSCREEN_POSITIONS,
              FULLSCREEN_TEX_COORDS,
              fullScreen = true,
            ),
          )
          cursor += durationUs
          hasItem = true
        }
      }
      val cellByIndex = HashMap<Int, Cell>()
      for (cell in section.cells) cellByIndex[cell.index] = cell
      for (batch in section.batches) {
        if (batch.clipAssetId.isEmpty() || batch.clipDuration <= 0.0) continue
        val durationUs = secondsToUs(batch.clipDuration)
        if (durationUs <= 0L) continue
        val uri = resolveUri(batch.clipAssetId) ?: throw MissingAssetException(batch.clipAssetId)
        val gapUs = secondsToUs(batch.start) - cursor
        if (gapUs > 1L) {
          builder.addGap(gapUs)
          cursor += gapUs
        }
        builder.addItem(videoItem(uri, durationUs, sourceWidth.toFloat(), sourceHeight.toFloat()))
        val rects = ArrayList<FrameRect>()
        for (cellIndex in batch.cellIndices) {
          cellByIndex[cellIndex]?.let { rects.add(it.rect) }
        }
        if (rects.isNotEmpty()) {
          windows.add(
            VideoWindow(
              cursor,
              cursor + durationUs,
              gridPositions(rects, plan.width, plan.height),
              gridTexCoords(rects.size, u0, u1, vBottom, vTop),
              fullScreen = false,
            ),
          )
        }
        cursor += durationUs
        hasItem = true
      }
    }
    if (!hasItem) return null
    addGap(builder, secondsToUs(plan.totalDuration) - cursor)
    return BuiltVideo(
      sequence = builder.build(),
      input = InputInfo(InputKind.VIDEO, windows),
    )
  }

  private fun gridPositions(rects: List<FrameRect>, width: Int, height: Int): FloatArray {
    val result = FloatArray(rects.size * 12)
    var offset = 0
    for (rect in rects) {
      val left = rect.x / width.toFloat() * 2f - 1f
      val right = (rect.x + rect.width) / width.toFloat() * 2f - 1f
      val top = 1f - rect.y / height.toFloat() * 2f
      val bottom = 1f - (rect.y + rect.height) / height.toFloat() * 2f
      result[offset++] = left
      result[offset++] = bottom
      result[offset++] = right
      result[offset++] = bottom
      result[offset++] = left
      result[offset++] = top
      result[offset++] = left
      result[offset++] = top
      result[offset++] = right
      result[offset++] = bottom
      result[offset++] = right
      result[offset++] = top
    }
    return result
  }

  private fun gridTexCoords(count: Int, u0: Float, u1: Float, vBottom: Float, vTop: Float): FloatArray {
    val result = FloatArray(count * 12)
    var offset = 0
    for (index in 0 until count) {
      result[offset++] = u0
      result[offset++] = vBottom
      result[offset++] = u1
      result[offset++] = vBottom
      result[offset++] = u0
      result[offset++] = vTop
      result[offset++] = u0
      result[offset++] = vTop
      result[offset++] = u1
      result[offset++] = vBottom
      result[offset++] = u1
      result[offset++] = vTop
    }
    return result
  }

  private fun buildVoice(plan: Plan): EditedMediaItemSequence? {
    val builder = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
    var cursor = 0L
    var hasVoice = false
    val batches = plan.sections.flatMap { it.batches }.sortedBy { it.start }
    for (batch in batches) {
      val start = secondsToUs(batch.start)
      addGap(builder, start - cursor)
      cursor = max(cursor, start)
      val voiceId = batch.voiceAssetId
      val voiceDuration = batch.voiceDuration ?: 0.0
      if (!voiceId.isNullOrEmpty() && voiceDuration > 0.0) {
        val durationUs = secondsToUs(min(voiceDuration, batch.duration))
        if (durationUs > 0L) {
          val uri = resolveUri(voiceId) ?: throw MissingAssetException(voiceId)
          builder.addItem(audioItem(uri, durationUs, null))
          cursor += durationUs
          hasVoice = true
        }
      }
    }
    if (!hasVoice) return null
    addGap(builder, secondsToUs(plan.totalDuration) - cursor)
    return builder.build()
  }

  private fun buildBgm(plan: Plan): EditedMediaItemSequence? {
    val bgm = plan.bgm ?: return null
    if (bgm.assetId.isEmpty() || bgm.duration <= 0.0 || bgm.sourceDuration <= 0.0) return null
    val builder = EditedMediaItemSequence.Builder(setOf(C.TRACK_TYPE_AUDIO))
    val uri = resolveUri(bgm.assetId) ?: throw MissingAssetException(bgm.assetId)
    var cursor = 0L
    val start = secondsToUs(bgm.start)
    addGap(builder, start - cursor)
    cursor = max(cursor, start)
    var remaining = secondsToUs(min(bgm.duration, plan.totalDuration - bgm.start))
    val sourceUs = max(1L, secondsToUs(bgm.sourceDuration))
    val gain = 10.0.pow(bgm.gainDb / 20.0).toFloat()
    var added = 0
    while (remaining > 0L) {
      val itemDuration = min(sourceUs, remaining)
      val fadeUs = secondsToUs(bgm.fadeOutSeconds)
      val isLast = remaining <= sourceUs
      val gainProcessor = buildGainProcessor(gain, itemDuration, if (isLast) fadeUs else 0L)
      builder.addItem(audioItem(uri, itemDuration, gainProcessor))
      remaining -= itemDuration
      cursor += itemDuration
      added += 1
    }
    if (added == 0) return null
    addGap(builder, secondsToUs(plan.totalDuration) - cursor)
    return builder.build()
  }

  private fun buildGainProcessor(
    gain: Float,
    durationUs: Long,
    fadeOutUs: Long,
  ): GainProcessor {
    val fadeDuration = if (fadeOutUs > 1L && durationUs > 1L) min(fadeOutUs, durationUs) else 0L
    val baseGain = DefaultGainProvider.Builder(gain).build()
    if (fadeDuration <= 1L) return GainProcessor(baseGain)
    return GainProcessor(
      VolumeFadeGainProvider(
        baseGain = gain,
        fadeStartUs = durationUs - fadeDuration,
        fadeDurationUs = fadeDuration,
      ),
    )
  }

  private class VolumeFadeGainProvider(
    private val baseGain: Float,
    private val fadeStartUs: Long,
    private val fadeDurationUs: Long,
  ) : GainProcessor.GainProvider {
    override fun getGainFactorAtSamplePosition(samplePosition: Long, sampleRate: Int): Float {
      val fadeStartSample = samplesAt(fadeStartUs, sampleRate)
      val fadeSamples = max(1L, samplesAt(fadeDurationUs, sampleRate))
      val fadeGain = if (samplePosition < fadeStartSample) {
        1f
      } else {
        ((fadeStartSample + fadeSamples - samplePosition).coerceAtLeast(0L).toFloat() / fadeSamples)
      }
      return baseGain * fadeGain
    }

    override fun isUnityUntil(samplePosition: Long, sampleRate: Int): Long {
      if (baseGain != 1f) return C.TIME_UNSET
      val fadeStartSample = samplesAt(fadeStartUs, sampleRate)
      if (samplePosition < fadeStartSample) return fadeStartSample
      return C.TIME_UNSET
    }

    private fun samplesAt(timeUs: Long, sampleRate: Int): Long =
      (timeUs * sampleRate + 500_000L) / 1_000_000L
  }

  private fun videoItem(
    uri: Uri,
    durationUs: Long,
    width: Float,
    height: Float,
  ): EditedMediaItem {
    val clipping = MediaItem.ClippingConfiguration.Builder()
      .setStartPositionMs(0L)
      .setEndPositionMs(max(1L, durationUs / 1000L))
      .build()
    val mediaItem = MediaItem.Builder()
      .setUri(uri)
      .setClippingConfiguration(clipping)
      .build()
    val presentation = Presentation.createForWidthAndHeight(
      max(1, width.roundToInt()),
      max(1, height.roundToInt()),
      Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP,
    )
    return EditedMediaItem.Builder(mediaItem)
      .setDurationUs(durationUs)
      .setRemoveAudio(true)
      .setEffects(Effects(emptyList(), listOf(presentation)))
      .build()
  }

  private fun audioItem(
    uri: Uri,
    durationUs: Long,
    gainProcessor: GainProcessor?,
  ): EditedMediaItem {
    val clipping = MediaItem.ClippingConfiguration.Builder()
      .setStartPositionMs(0L)
      .setEndPositionMs(max(1L, durationUs / 1000L))
      .build()
    val mediaItem = MediaItem.Builder()
      .setUri(uri)
      .setClippingConfiguration(clipping)
      .build()
    val effects = if (gainProcessor == null) {
      Effects.EMPTY
    } else {
      Effects(listOf(gainProcessor), emptyList())
    }
    return EditedMediaItem.Builder(mediaItem)
      .setDurationUs(durationUs)
      .setRemoveVideo(true)
      .setEffects(effects)
      .build()
  }

  private fun addGap(builder: EditedMediaItemSequence.Builder, durationUs: Long) {
    if (durationUs > 1L) builder.addGap(durationUs)
  }

  private fun secondsToUs(seconds: Double): Long =
    max(0L, (seconds * 1_000_000.0).roundToLong())

  private fun loadCards(plan: Plan, output: MutableMap<String, Bitmap?>) {
    val cells = ArrayList<Cell>()
    plan.opening?.let { cells.addAll(it.cells) }
    plan.sections.forEach { cells.addAll(it.cells) }
    for (cell in cells) {
      val key = cell.cardFile ?: cell.cardSourceFile ?: continue
      if (output.containsKey(key)) continue
      var bitmap = cell.cardFile?.let { decodeImageFile(cardFile(it), 1280) }
      if (bitmap == null && cell.cardSourceFile != null) {
        val source = decodeImageFile(cardFile(cell.cardSourceFile), 2560)
        if (source != null) {
          bitmap = if (cell.cardCrop == null) {
            source
          } else {
            cropBitmap(source, cell.cardCrop)
          }
          if (bitmap !== source) source.recycle()
        }
      }
      output[key] = bitmap
    }
  }

  private fun extractEndFrame(assetId: String, seekSeconds: Double, targetWidth: Int): Bitmap? {
    val uri = resolveUri(assetId) ?: return null
    val retriever = MediaMetadataRetriever()
    return try {
      retriever.setDataSource(context, uri)
      val seekUs = secondsToUs(seekSeconds)
      var bitmap = retriever.getFrameAtTime(seekUs, MediaMetadataRetriever.OPTION_CLOSEST)
      if (bitmap == null) {
        bitmap = retriever.getFrameAtTime(seekUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
      }
      if (bitmap == null) {
        bitmap = retriever.getFrameAtTime(-1L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
      }
      bitmap?.let { scaleBitmapWidth(toSoftwareBitmap(it), targetWidth) }
    } catch (_: Throwable) {
      null
    } finally {
      try {
        retriever.release()
      } catch (_: Throwable) {}
    }
  }

  private fun decodeImageFile(file: File?, maxDimension: Int): Bitmap? {
    if (file == null || !file.isFile || file.length() <= 0L) return null
    return try {
      val source = ImageDecoder.createSource(file)
      ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        val width = info.size.width
        val height = info.size.height
        val longest = max(width, height)
        if (longest > maxDimension) {
          val scale = maxDimension.toDouble() / longest.toDouble()
          decoder.setTargetSize(max(1, (width * scale).roundToInt()), max(1, (height * scale).roundToInt()))
        }
      }
    } catch (_: Throwable) {
      null
    }
  }

  private fun cropBitmap(source: Bitmap, crop: CardCrop): Bitmap {
    val left = floor(crop.x * source.width).toInt().coerceIn(0, source.width - 1)
    val top = floor(crop.y * source.height).toInt().coerceIn(0, source.height - 1)
    val right = ceil((crop.x + crop.width) * source.width).toInt().coerceIn(left + 1, source.width)
    val bottom = ceil((crop.y + crop.height) * source.height).toInt().coerceIn(top + 1, source.height)
    return Bitmap.createBitmap(source, left, top, right - left, bottom - top)
  }

  private fun scaleBitmapWidth(bitmap: Bitmap, width: Int): Bitmap {
    if (bitmap.width <= width || width <= 0) return bitmap
    val height = max(1, (bitmap.height.toDouble() * width.toDouble() / bitmap.width.toDouble()).roundToInt())
    val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
    if (scaled !== bitmap) bitmap.recycle()
    return scaled
  }

  private fun toSoftwareBitmap(bitmap: Bitmap): Bitmap {
    if (bitmap.config != Bitmap.Config.HARDWARE) return bitmap
    val copy = bitmap.copy(Bitmap.Config.ARGB_8888, false)
    bitmap.recycle()
    return copy ?: throw IllegalStateException("无法转换硬件位图")
  }

  private fun cardFile(fileName: String): File? {
    if (!cardNamePattern.matches(fileName)) return null
    val extension = fileName.substringAfterLast('.', "").lowercase(Locale.US)
    if (extension !in imageExtensions) return null
    val directory = File(context.filesDir, "cards").canonicalFile
    val target = File(directory, fileName).canonicalFile
    if (!target.path.startsWith(directory.path + File.separator)) return null
    return target
  }

  private fun releaseBitmaps(map: MutableMap<String, Bitmap?>) {
    for (bitmap in map.values) {
      try {
        bitmap?.recycle()
      } catch (_: Throwable) {
        // 位图可能已被 CanvasOverlay 在退出时回收。
      }
    }
    map.clear()
  }

  private fun deleteRecursively(file: File) {
    try {
      if (file.isDirectory) file.listFiles()?.forEach(::deleteRecursively)
      file.delete()
    } catch (_: Throwable) {
      // 临时文件清理失败不能覆盖渲染结果。
    }
  }

  private fun randomToken(): String = java.util.UUID.randomUUID().toString().replace("-", "").take(16)

  private class MissingAssetException(assetId: String) :
    IllegalStateException("素材不在本次扫描结果中：$assetId")

  private class PlanVideoCompositorSettings(
    private val width: Int,
    private val height: Int,
    private val inputs: List<InputInfo>,
  ) : VideoCompositorSettings {
    override fun getOutputSize(inputSizes: List<Size>): Size = Size(width, height)

    override fun getOverlaySettings(inputId: Int, presentationTimeUs: Long): OverlaySettings {
      val info = inputs.getOrNull(inputId) ?: return transparent()
      return when (info.kind) {
        InputKind.CLOCK -> transparent()
        InputKind.VIDEO -> {
          if (findVideoWindow(info.windows, presentationTimeUs) != null) opaqueFullScreen() else transparent()
        }
      }
    }

    private fun transparent(): OverlaySettings =
      StaticOverlaySettings.Builder().setAlphaScale(0f).build()

    private fun opaqueFullScreen(): OverlaySettings =
      StaticOverlaySettings.Builder()
        .setAlphaScale(1f)
        .setBackgroundFrameAnchor(0f, 0f)
        .setOverlayFrameAnchor(0f, 0f)
        .setScale(1f, 1f)
        .build()
  }

  private class BatchGridEffect(
    private val backgrounds: List<CellBackground>,
    private val windows: List<VideoWindow>,
  ) : GlEffect {
    override fun toGlShaderProgram(context: Context, useHdr: Boolean): GlShaderProgram =
      Program(useHdr, backgrounds, windows)

    private class Program(
      useHdr: Boolean,
      private val backgrounds: List<CellBackground>,
      private val windows: List<VideoWindow>,
    ) : BaseGlShaderProgram(useHdr, 1) {
      private var glProgram: GlProgram? = null

      override fun configure(inputWidth: Int, inputHeight: Int): Size =
        Size(inputWidth, inputHeight)

      override fun drawFrame(texId: Int, presentationTimeUs: Long) {
        val program = glProgram ?: GlProgram(VERTEX_SRC, FRAGMENT_SRC).also { glProgram = it }
        try {
          program.use()
          val window = findVideoWindow(windows, presentationTimeUs)
          if (window?.fullScreen == true) {
            drawQuad(program, texId, FULLSCREEN_POSITIONS, FULLSCREEN_TEX_COORDS, blend = false)
          } else {
            findCellBackground(backgrounds, presentationTimeUs)?.let { background ->
              if (presentationTimeUs >= background.introEndUs && background.positions.isNotEmpty()) {
                drawSolid(
                  program,
                  texId,
                  background.positions,
                  background.zeroTexCoords,
                  CELL_BACKGROUND_COLOR,
                )
              }
            }
            window?.let {
              drawQuad(program, texId, it.positions, it.texCoords, blend = true)
            }
          }
          GlUtil.checkGlError()
        } catch (e: GlUtil.GlException) {
          throw VideoFrameProcessingException.from(e)
        }
      }

      private fun drawQuad(
        program: GlProgram,
        texId: Int,
        positions: FloatArray,
        texCoords: FloatArray,
        blend: Boolean,
      ) {
        program.setBufferAttribute("aPosition", positions, 2)
        program.setBufferAttribute("aTexCoord", texCoords, 2)
        program.setSamplerTexIdUniform("uTexSampler", texId, 0)
        program.setFloatUniform("uUseTexture", 1f)
        program.bindAttributesAndUniforms()
        if (blend) {
          GLES20.glEnable(GLES20.GL_BLEND)
          GLES20.glBlendFuncSeparate(
            GLES20.GL_SRC_ALPHA,
            GLES20.GL_ONE_MINUS_SRC_ALPHA,
            GLES20.GL_ONE,
            GLES20.GL_ONE_MINUS_SRC_ALPHA,
          )
        } else {
          GLES20.glDisable(GLES20.GL_BLEND)
        }
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, positions.size / 2)
        if (blend) GLES20.glDisable(GLES20.GL_BLEND)
      }

      private fun drawSolid(
        program: GlProgram,
        texId: Int,
        positions: FloatArray,
        texCoords: FloatArray,
        color: FloatArray,
      ) {
        program.setBufferAttribute("aPosition", positions, 2)
        program.setBufferAttribute("aTexCoord", texCoords, 2)
        program.setSamplerTexIdUniform("uTexSampler", texId, 0)
        program.setFloatUniform("uUseTexture", 0f)
        program.setFloatsUniform("uColor", color)
        program.bindAttributesAndUniforms()
        GLES20.glDisable(GLES20.GL_BLEND)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, positions.size / 2)
      }

      override fun release() {
        super.release()
        try {
          glProgram?.delete()
          glProgram = null
        } catch (e: GlUtil.GlException) {
          throw VideoFrameProcessingException.from(e)
        }
      }
    }
  }

  private class PlanOverlay(
    private val plan: Plan,
    private val cards: Map<String, Bitmap?>,
    private val endFrame: (String) -> Bitmap?,
    private val prefetchEndFrame: (String) -> Unit,
  ) : CanvasOverlay(false) {
    private data class ProgressSpan(
      val element: String?,
      val left: Float,
      val right: Float,
    )

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      isFilterBitmap = true
      isDither = true
    }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
      textAlign = Paint.Align.CENTER
    }
    @Volatile
    private var prefetchedSection: Section? = null

    init {
      setCanvasSize(plan.width, plan.height)
    }

    override fun onDraw(canvas: Canvas, presentationTimeUs: Long) {
      canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR)
      val seconds = presentationTimeUs / 1_000_000.0
      plan.frameBand?.let { drawProgressBand(canvas, it, seconds) }
      canvas.save()
      try {
        canvas.clipRect(plan.frameContent.asRectF())
        val opening = plan.opening
        if (opening != null && seconds < opening.start + opening.duration) {
          drawOpening(canvas, opening, seconds - opening.start)
        } else {
          val section = plan.sections.lastOrNull { seconds >= it.start && seconds < it.end }
            ?: plan.sections.lastOrNull { seconds >= it.start }
          if (section != null) {
            prefetchSection(section)
            val local = seconds - section.start
            if (local >= section.introDuration) {
              drawSection(canvas, section, seconds)
            }
          }
        }
      } finally {
        canvas.restore()
      }
    }

    private fun prefetchSection(section: Section) {
      if (section === prefetchedSection) return
      prefetchedSection = section
      for (batch in section.batches) {
        if (batch.clipAssetId.isNotEmpty() && batch.clipDuration > 0.0) {
          prefetchEndFrame(batch.clipAssetId)
        }
      }
    }

    private fun drawOpening(canvas: Canvas, opening: Opening, time: Double) {
      val entrance = max(0.001, opening.entrance)
      canvas.save()
      try {
        canvas.clipRect(opening.wallRect.asRectF())
        for (cell in opening.cells) {
          val start = opening.cellStarts.getOrNull(cell.index) ?: opening.cellStarts.getOrNull(0) ?: 0.0
          if (time < start) continue
          val progress = min(1.0, max(0.0, (time - start) / entrance))
          val eased = 1.0 - (1.0 - progress).pow(3)
          val alpha = eased.toFloat()
          val offset = ((1.0 - eased) * 40.0 * (cell.rect.width / 320.0)).toFloat()
          drawEnteringCard(canvas, cell, alpha, offset)
        }
      } finally {
        canvas.restore()
      }
    }

    private fun drawSection(canvas: Canvas, section: Section, seconds: Double) {
      canvas.save()
      try {
        canvas.clipRect(section.wallRect.asRectF())
        for (cell in section.cells) {
          val batch = section.batchesByCell[cell.index]
          if (batch == null) {
            drawCard(canvas, cell, 1f, 0f, 0.68f)
            continue
          }
          val holdStart = batch.start + batch.clipDuration -
            if (batch.clipDuration > END_FRAME_HOLD_SECONDS) END_FRAME_HOLD_SECONDS else 0.0
          when {
            seconds < batch.start -> drawCard(canvas, cell, 1f, 0f, 0.68f)
            seconds >= holdStart -> drawFinishedFrame(canvas, cell, batch)
            else -> Unit
          }
        }
      } finally {
        canvas.restore()
      }
    }

    private fun drawEnteringCard(canvas: Canvas, cell: Cell, alpha: Float, offset: Float) {
      val rect = cell.rect.asRectF()
      val bitmap = cards[cell.cardFile ?: cell.cardSourceFile]
      canvas.save()
      canvas.clipRect(rect)
      paint.alpha = (255f * alpha).roundToInt().coerceIn(0, 255)
      if (bitmap == null) {
        fillPaint.color = COLOR_CELL_BACKGROUND
        fillPaint.alpha = paint.alpha
        canvas.drawRect(rect, fillPaint)
      } else {
        val shifted = RectF(rect.left, rect.top + offset, rect.right, rect.bottom + offset)
        drawCover(canvas, bitmap, shifted, paint)
      }
      canvas.restore()
    }

    private fun drawCard(
      canvas: Canvas,
      cell: Cell,
      alpha: Float,
      offset: Float,
      dim: Float,
    ) {
      val rect = cell.rect.asRectF()
      val bitmap = cards[cell.cardFile ?: cell.cardSourceFile]
      paint.alpha = (255f * alpha).roundToInt().coerceIn(0, 255)
      if (bitmap == null) {
        fillPaint.color = COLOR_CELL_BACKGROUND
        fillPaint.alpha = paint.alpha
        canvas.drawRect(rect, fillPaint)
        return
      }
      canvas.save()
      canvas.clipRect(rect)
      drawCover(canvas, bitmap, RectF(rect.left, rect.top + offset, rect.right, rect.bottom + offset), paint)
      if (dim > 0f) {
        fillPaint.color = Color.BLACK
        fillPaint.alpha = (255f * dim * alpha).roundToInt().coerceIn(0, 255)
        canvas.drawRect(rect, fillPaint)
      }
      canvas.restore()
    }

    private fun drawFinishedFrame(canvas: Canvas, cell: Cell, batch: Batch) {
      val bitmap = endFrame(batch.clipAssetId)
      if (bitmap == null) {
        drawCard(canvas, cell, 1f, 0f, 0.68f)
        return
      }
      val rect = cell.rect.asRectF()
      fillPaint.color = COLOR_CELL_BACKGROUND
      fillPaint.alpha = 255
      canvas.drawRect(rect, fillPaint)
      paint.alpha = 255
      canvas.save()
      canvas.clipRect(rect)
      drawCover(canvas, bitmap, rect, paint)
      canvas.restore()
    }

    private fun drawCover(canvas: Canvas, bitmap: Bitmap, destination: RectF, drawPaint: Paint) {
      if (destination.width() <= 0f || destination.height() <= 0f) return
      val rectRatio = destination.width() / destination.height()
      val imageRatio = bitmap.width.toFloat() / bitmap.height.toFloat()
      val sourceWidth: Float
      val sourceHeight: Float
      if (imageRatio > rectRatio) {
        sourceHeight = bitmap.height.toFloat()
        sourceWidth = sourceHeight * rectRatio
      } else {
        sourceWidth = bitmap.width.toFloat()
        sourceHeight = sourceWidth / rectRatio
      }
      val source = Rect(
        floor(((bitmap.width.toFloat() - sourceWidth) / 2f).toDouble()).toInt(),
        floor(((bitmap.height.toFloat() - sourceHeight) / 2f).toDouble()).toInt(),
        ceil(((bitmap.width.toFloat() + sourceWidth) / 2f).toDouble()).toInt(),
        ceil(((bitmap.height.toFloat() + sourceHeight) / 2f).toDouble()).toInt(),
      )
      canvas.drawBitmap(bitmap, source, destination, drawPaint)
    }

    private fun drawProgressBand(canvas: Canvas, rect: FrameRect, seconds: Double) {
      if (plan.progressSegments.isEmpty() || plan.totalDuration <= 0.0) return
      val band = rect.asRectF()
      canvas.save()
      try {
        canvas.clipRect(band)
        fillPaint.alpha = 255
        fillPaint.color = COLOR_TRACK
        canvas.drawRect(band, fillPaint)
        val progress = min(1.0, max(0.0, seconds / plan.totalDuration))
        val progressX = band.left + band.width() * progress.toFloat()
        if (progressX > band.left) {
          fillPaint.color = COLOR_FILL
          canvas.drawRect(band.left, band.top, progressX, band.bottom, fillPaint)
        }
        val spans = ArrayList<ProgressSpan>()
        for (segment in plan.progressSegments) {
          val start = segment.start.coerceIn(0.0, plan.totalDuration)
          val end = segment.end.coerceIn(start, plan.totalDuration)
          if (end <= start) continue
          val left = (band.left + band.width() * (start / plan.totalDuration).toFloat())
            .coerceIn(band.left, band.right)
          val right = (band.left + band.width() * (end / plan.totalDuration).toFloat())
            .coerceIn(band.left, band.right)
          if (right <= left) continue
          spans.add(ProgressSpan(segment.element, left, right))
        }
        val dividerWidth = max(3f, (band.width() * 0.0018f).roundToInt().toFloat())
        fillPaint.color = COLOR_DIVIDER
        for (span in spans.drop(1)) {
          val boundary = span.left
          if (boundary <= band.left || boundary >= band.right) continue
          canvas.drawRect(
            boundary - dividerWidth / 2f,
            band.top,
            boundary + dividerWidth / 2f,
            band.bottom,
            fillPaint,
          )
        }
        val labeledSpans = spans.filter { it.element != null }
        if (labeledSpans.isEmpty()) return
        val narrowest = labeledSpans.minOf { it.right - it.left }
        var fontSize = max(8f, (band.height() * 0.48f).roundToInt().toFloat())
        textPaint.textSize = fontSize
        val widest = labeledSpans.maxOf { textPaint.measureText(it.element ?: "") }
        val ratio = widest / fontSize
        fontSize = max(
          8f,
          min(fontSize, floor(((narrowest - dividerWidth * 2f) / (ratio + 0.28f)).toDouble()).toFloat()),
        )
        textPaint.textSize = fontSize
        textPaint.style = Paint.Style.FILL
        textPaint.color = COLOR_LABEL
        textPaint.strokeWidth = max(1f, fontSize * 0.14f)
        textPaint.strokeJoin = Paint.Join.ROUND
        val textMetrics = textPaint.fontMetrics
        val baselineOffset = -(textMetrics.ascent + textMetrics.descent) / 2f
        for (span in labeledSpans) {
          val element = span.element ?: continue
          canvas.save()
          try {
            canvas.clipRect(span.left, band.top, span.right, band.bottom)
            val centerX = (span.left + span.right) / 2f
            val centerY = (band.top + band.bottom) / 2f + baselineOffset
            textPaint.style = Paint.Style.STROKE
            textPaint.color = COLOR_LABEL_OUTLINE
            canvas.drawText(element, centerX, centerY, textPaint)
            textPaint.style = Paint.Style.FILL
            textPaint.color = COLOR_LABEL
            canvas.drawText(element, centerX, centerY, textPaint)
          } finally {
            canvas.restore()
          }
        }
      } finally {
        canvas.restore()
      }
    }

    companion object {
      private val COLOR_CELL_BACKGROUND = Color.rgb(27, 27, 31)
      private val COLOR_TRACK = Color.rgb(51, 51, 51)
      private val COLOR_FILL = Color.rgb(110, 110, 110)
      private val COLOR_DIVIDER = Color.rgb(236, 239, 243)
      private val COLOR_LABEL = Color.rgb(242, 245, 249)
      private val COLOR_LABEL_OUTLINE = Color.rgb(16, 19, 25)
    }
  }

  private companion object {
    private const val MAX_END_FRAME_CACHE = 32
    private const val END_FRAME_THREADS = 2
    private const val END_FRAME_SEEK_MARGIN_SECONDS = 0.05
    private const val END_FRAME_HOLD_SECONDS = 0.12
    private val CELL_BACKGROUND_COLOR = floatArrayOf(
      27f / 255f,
      27f / 255f,
      31f / 255f,
      1f,
    )
    private val FULLSCREEN_POSITIONS = floatArrayOf(
      -1f, -1f, 1f, -1f, -1f, 1f, -1f, 1f, 1f, -1f, 1f, 1f,
    )
    private val FULLSCREEN_TEX_COORDS = floatArrayOf(
      0f, 0f, 1f, 0f, 0f, 1f, 0f, 1f, 1f, 0f, 1f, 1f,
    )
    private val VERTEX_SRC =
      "#version 100\nattribute vec2 aPosition;\nattribute vec2 aTexCoord;\nvarying vec2 vTexCoord;\nvoid main() {\n  gl_Position = vec4(aPosition, 0.0, 1.0);\n  vTexCoord = aTexCoord;\n}\n"
    private val FRAGMENT_SRC =
      "#version 100\nprecision mediump float;\nuniform sampler2D uTexSampler;\nuniform vec4 uColor;\nuniform float uUseTexture;\nvarying vec2 vTexCoord;\nvoid main() {\n  vec4 sampled = texture2D(uTexSampler, vTexCoord);\n  gl_FragColor = mix(uColor, sampled, uUseTexture);\n}\n"

    private fun findVideoWindow(windows: List<VideoWindow>, timeUs: Long): VideoWindow? {
      var low = 0
      var high = windows.size - 1
      while (low <= high) {
        val mid = (low + high) ushr 1
        if (windows[mid].startUs <= timeUs) low = mid + 1 else high = mid - 1
      }
      val candidate = windows.getOrNull(high)
      if (candidate == null || timeUs >= candidate.endUs) return null
      return candidate
    }

    private fun findCellBackground(
      backgrounds: List<CellBackground>,
      timeUs: Long,
    ): CellBackground? {
      var candidate: CellBackground? = null
      for (background in backgrounds) {
        if (timeUs >= background.startUs && timeUs < background.endUs) return background
        if (timeUs >= background.startUs) candidate = background
      }
      return candidate
    }
  }
}
