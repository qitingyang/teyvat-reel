import {
  CELL_HEIGHT,
  CELL_WIDTH,
  type Timeline,
  type TimelineBatch,
} from '@shared/domain/composition'
import { toMediaAssetKey } from '@shared/domain/asset-url'
import { progressFrame, type ProgressBarPlacement } from '@shared/domain/progress-bar'
import { loadCardImage } from '@renderer/core/render/cards'
import {
  containScale,
  exportSize,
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
import {
  createVideoEncoder,
  fitH264MaxLevel,
  h264CodecString,
  h264Level,
  type VideoEncoderSession,
} from './video-encoder'

export type BitratePreset = 'lower' | 'recommended' | 'higher'
export type ResolutionPreset = 'canvas' | '2160p' | '1440p' | '1080p' | '720p'
export const FRAME_RATES = [30, 60] as const
export type FrameRate = (typeof FRAME_RATES)[number]

export const BITRATE_PRESETS: ReadonlyArray<{ id: BitratePreset; label: string; bpp: number }> = [
  { id: 'lower', label: '更低', bpp: 0.092 },
  { id: 'recommended', label: '推荐', bpp: 0.136 },
  { id: 'higher', label: '更高', bpp: 0.18 },
]
export const DEFAULT_BITRATE_PRESET: BitratePreset = 'recommended'

export const RESOLUTION_PRESETS: ReadonlyArray<{ id: ResolutionPreset; label: string }> = [
  { id: 'canvas', label: '跟随画面' },
  { id: '2160p', label: '2160p（4K）' },
  { id: '1440p', label: '1440p（2K）' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
]
export const DEFAULT_RESOLUTION: ResolutionPreset = 'canvas'

const SHORT_EDGES: Record<Exclude<ResolutionPreset, 'canvas'>, number> = {
  '2160p': 2160,
  '1440p': 1440,
  '1080p': 1080,
  '720p': 720,
}

export const DEFAULT_FRAME_RATE: FrameRate = 30
const BITRATE_STEP = 100_000
export const MIN_VIDEO_BITRATE = 500_000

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

interface ExportVideoSettings {
  bitratePreset: BitratePreset
  resolution: ResolutionPreset
  frameRate: FrameRate
  progressBarPlacement: ProgressBarPlacement
}

export interface ExportVideo {
  width: number
  height: number
  fps: number
  bitrate: number
  codec: string
  level: string
  cellWidth: number
  cellHeight: number
  contentWidth: number
  contentHeight: number
  progressBarPlacement: ProgressBarPlacement
}

function evenUp(value: number): number {
  return Math.max(2, Math.ceil(value / 2) * 2)
}

function evenDown(value: number): number {
  return Math.max(2, Math.floor(value / 2) * 2)
}

function presetSize(timeline: Timeline, resolution: ResolutionPreset): ExportSize {
  const wall = exportSize(timeline)
  if (resolution === 'canvas') {
    return { width: evenUp(wall.width), height: evenUp(wall.height) }
  }
  const scale = SHORT_EDGES[resolution] / Math.min(wall.width, wall.height)
  return { width: evenUp(wall.width * scale), height: evenUp(wall.height * scale) }
}

function fitFrame(
  content: ExportSize,
  placement: ProgressBarPlacement,
  fps: number,
): { content: ExportSize; frame: ExportSize } {
  let fittedContent = content
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const frame = progressFrame(fittedContent, placement)
    const fitted = fitH264MaxLevel(frame.width, frame.height, fps)
    if (fitted.width === frame.width && fitted.height === frame.height) {
      return { content: fittedContent, frame: fitted }
    }

    const ratio = Math.min(fitted.width / frame.width, fitted.height / frame.height)
    const next = {
      width: evenDown(fittedContent.width * ratio),
      height: evenDown(fittedContent.height * ratio),
    }
    if (next.width === fittedContent.width && next.height === fittedContent.height) break
    fittedContent = next
  }
  throw new Error('当前分辨率或帧率过高，无法导出。请降低分辨率或帧率后重试。')
}

export function cellSize(timeline: Timeline, size: ExportSize): { width: number; height: number } {
  const wall = timeline.sections[0]
  if (wall === undefined) return { width: CELL_WIDTH, height: CELL_HEIGHT }
  const scale = containScale(wall, size)
  return {
    width: Math.ceil(CELL_WIDTH * scale),
    height: Math.ceil(CELL_HEIGHT * scale),
  }
}

export function resolveExportVideo(timeline: Timeline, settings: ExportVideoSettings): ExportVideo {
  const target = presetSize(timeline, settings.resolution)
  const size = fitFrame(target, settings.progressBarPlacement, settings.frameRate)
  const tier = BITRATE_PRESETS.find((preset) => preset.id === settings.bitratePreset)
  if (tier === undefined) throw new Error('所选画质暂时不可用，请重新选择后重试。')
  const rawBitrate = size.frame.width * size.frame.height * settings.frameRate * tier.bpp
  const bitrate = Math.max(MIN_VIDEO_BITRATE, Math.round(rawBitrate / BITRATE_STEP) * BITRATE_STEP)
  const level = h264Level(size.frame.width, size.frame.height, settings.frameRate)
  const cell = cellSize(timeline, size.content)
  return {
    width: size.frame.width,
    height: size.frame.height,
    fps: settings.frameRate,
    bitrate,
    codec: h264CodecString(level),
    level: level.name,
    cellWidth: cell.width,
    cellHeight: cell.height,
    contentWidth: size.content.width,
    contentHeight: size.content.height,
    progressBarPlacement: settings.progressBarPlacement,
  }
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
  const sources: FrameSources = createFrameSources(timeline, cellSize(timeline, contentSize).width)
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
