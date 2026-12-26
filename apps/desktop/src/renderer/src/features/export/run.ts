import { type Timeline, type TimelineBatch } from '@shared/domain/composition'
import { toMediaAssetKey } from '@shared/domain/asset-url'
import type { ExportVideo } from '@shared/domain/export-rules'
import { loadCardImage } from '@renderer/core/render/cards'
import {
  locate,
  renderFrame,
  type ExportSize,
  type FrameContext,
  type FrameSource,
} from '@renderer/core/render/compositor'
import { toDrawableFrame } from '@renderer/core/render/frames'
import { loadProgressBarFont } from '@renderer/core/render/progress-bar'
import { createFrameSources, type FrameSources } from '@renderer/core/render/sources'
import { createAudioEncoder, type AudioEncoderSession } from './audio-encoder'
import { createMuxer, type MuxChunk, type Muxer } from './muxer'
import { createVideoEncoder, type VideoEncoderSession } from './video-encoder'

export {
  BITRATE_PRESETS,
  DEFAULT_BITRATE_PRESET,
  DEFAULT_EXPORT_SETTINGS,
  DEFAULT_FRAME_RATE,
  DEFAULT_RESOLUTION,
  FRAME_RATES,
  MIN_VIDEO_BITRATE,
  RESOLUTION_PRESETS,
  resolveExportVideo,
  type BitratePreset,
  type ExportVideo,
  type ExportVideoSettings,
  type FrameRate,
  type ResolutionPreset,
} from '@shared/domain/export-rules'

export interface ExportProgress {
  phase: 'thumbnails' | 'audio' | 'video' | 'finalizing'
  done: number
  total: number
}

export interface ExportRequest {
  timeline: Timeline
  audio: AudioBuffer
  video: ExportVideo
  write: (chunk: MuxChunk) => Promise<void>
  onProgress?: (progress: ExportProgress) => void
  signal?: AbortSignal
}

interface ExportResult {
  frames: number
}

function abortIfRequested(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new Error('导出已取消')
}

function ignoreCleanupError(cleanup: () => void): void {
  try {
    cleanup()
  } catch {
    // 清理失败不能覆盖导出错误。
  }
}

function closeBitmaps(cards: Map<string, ImageBitmap | null>): void {
  for (const bitmap of cards.values()) {
    if (bitmap !== null) ignoreCleanupError(() => bitmap.close())
  }
  cards.clear()
}

async function prepareCards(
  timeline: Timeline,
  onProgress: ((progress: ExportProgress) => void) | undefined,
  signal: AbortSignal | undefined,
): Promise<Map<string, ImageBitmap | null>> {
  const urls = new Set<string>()
  for (const section of timeline.sections) {
    for (const cell of section.cells) {
      if (cell.cardUrl !== null) urls.add(cell.cardUrl)
    }
  }

  const cards = new Map<string, ImageBitmap | null>()
  try {
    let done = 0
    for (const url of urls) {
      abortIfRequested(signal)
      cards.set(url, await loadCardImage(url))
      done += 1
      onProgress?.({ phase: 'thumbnails', done, total: urls.size })
    }
    return cards
  } catch (cause) {
    closeBitmaps(cards)
    throw cause
  }
}

function closeFinished(frames: Map<string, FrameSource>): void {
  for (const frame of frames.values()) {
    const image = frame.image
    if (image instanceof ImageBitmap) ignoreCleanupError(() => image.close())
  }
  frames.clear()
}

async function cleanupFailedExport(
  encoder: VideoEncoderSession | null,
  audioSession: AudioEncoderSession | null,
  tasks: Promise<unknown>[],
  muxer: Muxer,
): Promise<void> {
  ignoreCleanupError(() => encoder?.abort())
  ignoreCleanupError(() => audioSession?.abort())
  await Promise.allSettled(tasks)
  await muxer.cancel().catch(() => undefined)
}

async function encodeVideo(
  timeline: Timeline,
  video: ExportVideo,
  cards: Map<string, ImageBitmap | null>,
  session: VideoEncoderSession,
  onProgress: (progress: ExportProgress) => void,
  signal: AbortSignal | undefined,
): Promise<number> {
  const canvas = new OffscreenCanvas(video.width, video.height)
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('无法准备导出画面，请降低分辨率后重试。')
  context.imageSmoothingQuality = 'high'

  const contentSize: ExportSize = { width: video.contentWidth, height: video.contentHeight }
  const sources: FrameSources = createFrameSources(timeline, video.cellWidth)
  const finishedFrames = new Map<string, FrameSource>()
  const frameDurationUs = Math.round(1_000_000 / video.fps)
  const totalFrames = Math.round(timeline.totalDuration * video.fps)
  let currentBatch: TimelineBatch | null = null

  try {
    if (video.progressBarPlacement !== 'off') await loadProgressBarFont()
    for (let index = 0; index < totalFrames; index += 1) {
      abortIfRequested(signal)
      const time = index / video.fps
      const location = locate(timeline, time)

      if (location.batch !== currentBatch) {
        if (currentBatch !== null) {
          const assetKey = toMediaAssetKey(currentBatch.clip.source, 'clip')
          if (!finishedFrames.has(assetKey)) {
            const last = await sources.finish(currentBatch)
            if (last !== null) finishedFrames.set(assetKey, last)
          }
        }
        currentBatch = location.batch
      }

      const intro = toDrawableFrame(await sources.intro(location))
      const batch = toDrawableFrame(await sources.batch(location))
      const frame: FrameContext = {
        timeline,
        time,
        size: { width: video.width, height: video.height },
        contentSize,
        progressBarPlacement: video.progressBarPlacement,
        cards,
        introFrame: intro,
        batchFrame: batch,
        batchAssetKey:
          location.batch === null ? null : toMediaAssetKey(location.batch.clip.source, 'clip'),
        finishedFrames,
      }
      renderFrame(context, frame)

      const videoFrame = new VideoFrame(canvas, {
        timestamp: index * frameDurationUs,
        duration: frameDurationUs,
      })
      try {
        await session.encode(videoFrame)
      } finally {
        ignoreCleanupError(() => videoFrame.close())
      }
      onProgress({ phase: 'video', done: index + 1, total: totalFrames })
    }
    await session.finish()
    return totalFrames
  } finally {
    ignoreCleanupError(() => sources.dispose())
    closeFinished(finishedFrames)
  }
}

export async function runExport(request: ExportRequest): Promise<ExportResult> {
  const timeline = JSON.parse(JSON.stringify(request.timeline)) as Timeline
  const { audio, write, onProgress, signal } = request
  const video = request.video
  const durationSeconds = timeline.totalDuration

  const muxer: Muxer = createMuxer({
    durationSeconds,
    fps: video.fps,
    bitrate: video.bitrate,
    write,
  })
  let encoder: VideoEncoderSession | null = null
  let audioSession: AudioEncoderSession | null = null
  let finished = false
  const tasks: Promise<unknown>[] = []

  try {
    const cards = await prepareCards(timeline, onProgress, signal)
    try {
      abortIfRequested(signal)
      await muxer.start()

      encoder = await createVideoEncoder(
        {
          width: video.width,
          height: video.height,
          fps: video.fps,
          bitrate: video.bitrate,
          codec: video.codec,
        },
        muxer.video,
      )
      audioSession = await createAudioEncoder(muxer.audio)
      abortIfRequested(signal)

      onProgress?.({ phase: 'audio', done: 0, total: 1 })
      const audioTask = audioSession.encode(audio, (done, total) =>
        onProgress?.({ phase: 'audio', done, total }),
      )
      const videoTask = encodeVideo(
        timeline,
        video,
        cards,
        encoder,
        (progress) => onProgress?.(progress),
        signal,
      )
      tasks.push(audioTask, videoTask)

      await Promise.race(tasks)
      await Promise.all(tasks)
      const frames = await videoTask

      onProgress?.({ phase: 'finalizing', done: 0, total: 1 })
      await muxer.finalize()
      finished = true
      onProgress?.({ phase: 'finalizing', done: 1, total: 1 })
      return { frames }
    } finally {
      closeBitmaps(cards)
    }
  } finally {
    if (!finished) {
      await cleanupFailedExport(encoder, audioSession, tasks, muxer)
    }
  }
}
