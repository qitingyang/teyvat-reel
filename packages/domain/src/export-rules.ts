import { CELL_HEIGHT, CELL_WIDTH, DEFAULT_COMPOSITION, canvasSize } from './composition'
import { progressFrame, type ProgressBarPlacement, type ProgressFrame } from './progress-bar'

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

/** 写入项目 JSON 的导出偏好（不会记录输出路径或平台临时文件）。 */
export interface ExportSettings {
  resolution: ResolutionPreset
  frameRate: FrameRate
  bitratePreset: BitratePreset
}

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  resolution: DEFAULT_RESOLUTION,
  frameRate: DEFAULT_FRAME_RATE,
  bitratePreset: DEFAULT_BITRATE_PRESET,
}

export interface ExportVideoSettings extends ExportSettings {
  progressBarPlacement: ProgressBarPlacement
}

export interface OutputSize {
  width: number
  height: number
}

export interface OutputDimensions {
  width: number
  height: number
  fps: FrameRate
  contentWidth: number
  contentHeight: number
  cellWidth: number
  cellHeight: number
  level: string
  codec: string
  progressBarPlacement: ProgressBarPlacement
}

export interface ExportVideo extends OutputDimensions {
  bitrate: number
}

/** 只依赖时间线的画布/分段尺寸，允许传入中立时间线或桌面时间线。 */
export interface OutputTimeline {
  sections: readonly {
    canvasWidth: number
    canvasHeight: number
  }[]
}

export interface OutputDimensionSettings {
  resolution: ResolutionPreset
  frameRate: FrameRate
  progressBarPlacement: ProgressBarPlacement
}

export interface OutputFrameSize {
  width: number
  height: number
}

const H264_HIGH_PROFILE_PREFIX = 'avc1.6400'
/** 每项对应 H.264 的 MaxFS（宏块/帧）与 MaxMBPS（宏块/秒）。 */
const H264_LEVELS = [
  { maxFrameMbs: 3600, ceiling: 108_000, idc: 0x1f, name: '3.1' },
  { maxFrameMbs: 8192, ceiling: 245_760, idc: 0x28, name: '4.0' },
  { maxFrameMbs: 8704, ceiling: 522_240, idc: 0x2a, name: '4.2' },
  { maxFrameMbs: 36_864, ceiling: 983_040, idc: 0x33, name: '5.1' },
  { maxFrameMbs: 36_864, ceiling: 2_073_600, idc: 0x34, name: '5.2' },
] as const

const MAX_ENCODER_EDGE = 4096
const H264_MAX_LEVEL = H264_LEVELS[H264_LEVELS.length - 1]

interface H264Level {
  idc: number
  name: string
}

function frameMacroblocks(width: number, height: number): number {
  return Math.ceil(width / 16) * Math.ceil(height / 16)
}

export function h264Level(width: number, height: number, fps: number): H264Level {
  const frameMbs = frameMacroblocks(width, height)
  const macroblocksPerSecond = frameMbs * fps
  const level = H264_LEVELS.find(
    (candidate) => frameMbs <= candidate.maxFrameMbs && macroblocksPerSecond <= candidate.ceiling,
  )
  if (level === undefined) {
    throw new Error('当前分辨率或帧率过高，无法导出。请降低分辨率或帧率后重试。')
  }
  return { idc: level.idc, name: level.name }
}

export function h264CodecString(level: Pick<H264Level, 'idc'>): string {
  return H264_HIGH_PROFILE_PREFIX + level.idc.toString(16).toUpperCase().padStart(2, '0')
}

const evenDown = (value: number): number => Math.max(2, Math.floor(value / 2) * 2)

export function fitH264MaxLevel(
  width: number,
  height: number,
  fps: number,
): { width: number; height: number } {
  const fits = (candidateWidth: number, candidateHeight: number): boolean => {
    const frameMbs = frameMacroblocks(candidateWidth, candidateHeight)
    return (
      frameMbs <= H264_MAX_LEVEL.maxFrameMbs &&
      frameMbs * fps <= H264_MAX_LEVEL.ceiling &&
      candidateWidth <= MAX_ENCODER_EDGE &&
      candidateHeight <= MAX_ENCODER_EDGE
    )
  }

  const wholeWidth = Math.max(2, Math.floor(width))
  const wholeHeight = Math.max(2, Math.floor(height))
  if (fits(wholeWidth, wholeHeight)) return { width: wholeWidth, height: wholeHeight }

  // 宏块按边向上取整，缩放后仍可能多出一行或一列。
  const allowed = Math.min(H264_MAX_LEVEL.maxFrameMbs, Math.floor(H264_MAX_LEVEL.ceiling / fps))
  const scaled = (ratio: number) => ({
    width: evenDown(wholeWidth * ratio),
    height: evenDown(wholeHeight * ratio),
  })
  let factor = Math.min(
    Math.sqrt(allowed / frameMacroblocks(wholeWidth, wholeHeight)),
    MAX_ENCODER_EDGE / wholeWidth,
    MAX_ENCODER_EDGE / wholeHeight,
  )
  const step = 2 / Math.max(wholeWidth, wholeHeight)
  let fitted = scaled(factor)
  while (!fits(fitted.width, fitted.height) && factor > 0) {
    factor -= step
    fitted = scaled(factor)
  }
  return fitted
}

function evenUp(value: number): number {
  return Math.max(2, Math.ceil(value / 2) * 2)
}

export function outputWallSize(timeline: OutputTimeline): OutputSize {
  if (timeline.sections.length === 0) {
    return canvasSize(1, 1, DEFAULT_COMPOSITION)
  }
  const first = timeline.sections[0]
  return { width: first.canvasWidth, height: first.canvasHeight }
}

function presetSize(timeline: OutputTimeline, resolution: ResolutionPreset): OutputSize {
  const wall = outputWallSize(timeline)
  if (resolution === 'canvas') {
    return { width: evenUp(wall.width), height: evenUp(wall.height) }
  }
  const scale = SHORT_EDGES[resolution] / Math.min(wall.width, wall.height)
  return { width: evenUp(wall.width * scale), height: evenUp(wall.height * scale) }
}

function fitFrame(
  content: OutputSize,
  placement: ProgressBarPlacement,
  fps: FrameRate,
): { content: OutputSize; frame: OutputSize } {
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

function resizeDimensionsToFrame(
  timeline: OutputTimeline,
  dimensions: OutputDimensions,
  frameSize: OutputFrameSize,
): OutputDimensions {
  const width = Math.floor(frameSize.width)
  const height = Math.floor(frameSize.height)
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) {
    throw new Error('设备返回的导出规格无效，请重新检测后再试。')
  }
  if (width % 2 !== 0 || height % 2 !== 0) {
    throw new Error('设备返回的导出规格不支持偶数对齐，请重新检测后再试。')
  }

  const originalBandHeight = Math.max(0, dimensions.height - dimensions.contentHeight)
  const maxBandHeight = Math.max(0, height - 2)
  const scaledBandHeight =
    dimensions.progressBarPlacement === 'off' || originalBandHeight === 0
      ? 0
      : Math.max(40, evenUp(Math.round((originalBandHeight * height) / dimensions.height)))
  const bandHeight = Math.min(maxBandHeight, scaledBandHeight)
  const contentHeight = height - bandHeight
  const level = h264Level(width, height, dimensions.fps)
  const wall = timeline.sections[0]
  const scale =
    wall === undefined ? 1 : Math.min(width / wall.canvasWidth, contentHeight / wall.canvasHeight)
  return {
    ...dimensions,
    width,
    height,
    contentWidth: width,
    contentHeight,
    cellWidth: Math.ceil(CELL_WIDTH * scale),
    cellHeight: Math.ceil(CELL_HEIGHT * scale),
    level: level.name,
    codec: h264CodecString(level),
  }
}

export function calculateOutputDimensions(
  timeline: OutputTimeline,
  settings: OutputDimensionSettings,
): OutputDimensions {
  const target = presetSize(timeline, settings.resolution)
  const size = fitFrame(target, settings.progressBarPlacement, settings.frameRate)
  const level = h264Level(size.frame.width, size.frame.height, settings.frameRate)
  const wall = timeline.sections[0]
  const scale =
    wall === undefined
      ? 1
      : Math.min(size.content.width / wall.canvasWidth, size.content.height / wall.canvasHeight)
  return {
    width: size.frame.width,
    height: size.frame.height,
    fps: settings.frameRate,
    contentWidth: size.content.width,
    contentHeight: size.content.height,
    cellWidth: Math.ceil(CELL_WIDTH * scale),
    cellHeight: Math.ceil(CELL_HEIGHT * scale),
    level: level.name,
    codec: h264CodecString(level),
    progressBarPlacement: settings.progressBarPlacement,
  }
}

export function calculateVideoBitrate(
  dimensions: Pick<OutputDimensions, 'width' | 'height' | 'fps'>,
  preset: BitratePreset,
): number {
  const tier = BITRATE_PRESETS.find((candidate) => candidate.id === preset)
  if (tier === undefined) throw new Error('所选画质暂时不可用，请重新选择后重试。')
  const rawBitrate = dimensions.width * dimensions.height * dimensions.fps * tier.bpp
  return Math.max(MIN_VIDEO_BITRATE, Math.round(rawBitrate / BITRATE_STEP) * BITRATE_STEP)
}

export function resolveExportVideo(
  timeline: OutputTimeline,
  settings: ExportVideoSettings,
  frameSize?: OutputFrameSize,
): ExportVideo {
  const calculated = calculateOutputDimensions(timeline, {
    resolution: settings.resolution,
    frameRate: settings.frameRate,
    progressBarPlacement: settings.progressBarPlacement,
  })
  const dimensions =
    frameSize === undefined ? calculated : resizeDimensionsToFrame(timeline, calculated, frameSize)
  return {
    ...dimensions,
    bitrate: calculateVideoBitrate(dimensions, settings.bitratePreset),
  }
}

export function progressFrameForOutput(
  dimensions: Pick<OutputDimensions, 'width' | 'height' | 'contentHeight' | 'progressBarPlacement'>,
): ProgressFrame {
  const bandHeight = Math.max(0, dimensions.height - dimensions.contentHeight)
  if (dimensions.progressBarPlacement === 'off' || bandHeight === 0) {
    return {
      width: dimensions.width,
      height: dimensions.height,
      content: { x: 0, y: 0, width: dimensions.width, height: dimensions.height },
      band: null,
    }
  }
  if (dimensions.progressBarPlacement === 'top') {
    return {
      width: dimensions.width,
      height: dimensions.height,
      content: {
        x: 0,
        y: bandHeight,
        width: dimensions.width,
        height: dimensions.contentHeight,
      },
      band: { x: 0, y: 0, width: dimensions.width, height: bandHeight },
    }
  }
  return {
    width: dimensions.width,
    height: dimensions.height,
    content: {
      x: 0,
      y: 0,
      width: dimensions.width,
      height: dimensions.contentHeight,
    },
    band: {
      x: 0,
      y: dimensions.contentHeight,
      width: dimensions.width,
      height: bandHeight,
    },
  }
}
