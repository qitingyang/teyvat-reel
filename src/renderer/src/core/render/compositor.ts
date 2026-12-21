import {
  DEFAULT_COMPOSITION,
  canvasSize,
  type Timeline,
  type TimelineBatch,
  type TimelineOpening,
  type TimelineSection,
} from '@shared/domain/composition'
import { toMediaAssetKey } from '@shared/domain/asset-url'
import { progressFrame, type ProgressBarPlacement } from '@shared/domain/progress-bar'
import {
  BACKDROP,
  drawEnteringCard,
  drawFrameCell,
  drawTravelerCard,
  drawSectionWall,
} from './draw'
import { computeLayout, type Layout, type Rect } from './layout'
import { drawProgressBand } from './progress-bar'

export interface ExportSize {
  width: number
  height: number
}

export interface FrameSource {
  image: CanvasImageSource
  width: number
  height: number
}

export interface FrameContext {
  timeline: Timeline
  time: number
  size: ExportSize
  contentSize: ExportSize
  progressBarPlacement: ProgressBarPlacement
  cards: Map<string, ImageBitmap | null>
  introFrame: FrameSource | null
  batchFrame: FrameSource | null
  batchAssetKey: string | null
  finishedFrames: Map<string, FrameSource>
}

export interface FrameLocation {
  opening: boolean
  section: TimelineSection | null
  intro: boolean
  batch: TimelineBatch | null
  localTime: number
}

interface WallSize {
  canvasWidth: number
  canvasHeight: number
}

export function exportSize(timeline: Timeline): ExportSize {
  if (timeline.sections.length === 0) {
    const size = canvasSize(1, 1, DEFAULT_COMPOSITION)
    return { width: size.width, height: size.height }
  }
  const first = timeline.sections[0]
  return { width: first.canvasWidth, height: first.canvasHeight }
}

export function locate(timeline: Timeline, time: number): FrameLocation {
  const sections = timeline.sections
  if (sections.length === 0) throw new Error('时间线还没有可播放的内容，请先完善旅行者设置。')

  let remaining = Math.max(0, time)
  const opening = timeline.opening
  if (opening !== null) {
    if (remaining < opening.duration) {
      return { opening: true, section: null, intro: false, batch: null, localTime: remaining }
    }
    remaining -= opening.duration
  }

  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    const isLast = index === sections.length - 1
    if (remaining < section.duration || isLast) {
      const local = Math.min(remaining, section.duration)
      if (local < section.introDuration) {
        return { opening: false, section, intro: true, batch: null, localTime: local }
      }

      const wallTime = local - section.introDuration
      let offset = 0
      for (const batch of section.batches) {
        if (wallTime < offset + batch.duration) {
          return { opening: false, section, intro: false, batch, localTime: wallTime - offset }
        }
        offset += batch.duration
      }

      const lastBatch = section.batches[section.batches.length - 1] ?? null
      return {
        opening: false,
        section,
        intro: false,
        batch: lastBatch,
        localTime: lastBatch === null ? 0 : lastBatch.duration,
      }
    }
    remaining -= section.duration
  }

  throw new Error('暂时无法定位到时间线上的画面，请重新打开项目后重试。')
}

export function sectionRect(wall: WallSize, size: ExportSize): Rect {
  return {
    x: Math.round((size.width - wall.canvasWidth) / 2),
    y: Math.round((size.height - wall.canvasHeight) / 2),
    width: wall.canvasWidth,
    height: wall.canvasHeight,
  }
}

export function containScale(wall: WallSize, size: ExportSize): number {
  return Math.min(size.width / wall.canvasWidth, size.height / wall.canvasHeight)
}

function layoutFor(section: TimelineSection, gap: number): Layout {
  return computeLayout(section.columns, section.rows, { ...DEFAULT_COMPOSITION, gap })
}

function batchesByCell(section: TimelineSection): Map<number, TimelineBatch> {
  const result = new Map<number, TimelineBatch>()
  for (const batch of section.batches) {
    for (const index of batch.cellIndices) result.set(index, batch)
  }
  return result
}

function drawFilled(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: FrameSource,
  rect: Rect,
): void {
  const rectRatio = rect.width / rect.height
  const frameRatio = frame.width / frame.height
  const sourceWidth = frameRatio > rectRatio ? frame.height * rectRatio : frame.width
  const sourceHeight = frameRatio > rectRatio ? frame.height : frame.width / rectRatio
  context.drawImage(
    frame.image,
    (frame.width - sourceWidth) / 2,
    (frame.height - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  )
}

function drawOpening(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  opening: TimelineOpening,
  time: number,
  size: ExportSize,
  gap: number,
  cards: Map<string, ImageBitmap | null>,
): void {
  const layout = computeLayout(opening.columns, opening.rows, { ...DEFAULT_COMPOSITION, gap })
  const origin = sectionRect(opening, size)
  const scale = containScale(opening, size)

  context.save()
  context.translate(origin.x, origin.y)
  context.translate(opening.canvasWidth / 2, opening.canvasHeight / 2)
  context.scale(scale, scale)
  context.translate(-opening.canvasWidth / 2, -opening.canvasHeight / 2)

  opening.cells.forEach((cell, index) => {
    const start = opening.cellStarts[index]
    const rect = layout.cells[index]
    if (start === undefined || rect === undefined || time < start) return

    const image = cell.cardUrl === null ? null : (cards.get(cell.cardUrl) ?? null)
    drawEnteringCard(context, rect, image, Math.min(1, (time - start) / opening.entrance))
  })

  context.restore()
}

function renderContentFrame(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: FrameContext,
): void {
  context.fillStyle = BACKDROP
  context.fillRect(0, 0, frame.size.width, frame.size.height)

  const location = locate(frame.timeline, frame.time)

  if (location.opening) {
    const opening = frame.timeline.opening
    if (opening !== null) {
      drawOpening(context, opening, frame.time, frame.size, frame.timeline.gap, frame.cards)
    }
    return
  }

  const section = location.section
  if (section === null) return

  if (location.intro && frame.introFrame !== null) {
    drawFilled(context, frame.introFrame, {
      x: 0,
      y: 0,
      width: frame.size.width,
      height: frame.size.height,
    })
    return
  }

  const origin = sectionRect(section, frame.size)
  const scale = containScale(section, frame.size)
  const layout = layoutFor(section, frame.timeline.gap)
  const byCell = batchesByCell(section)

  context.save()
  context.translate(origin.x, origin.y)
  context.translate(section.canvasWidth / 2, section.canvasHeight / 2)
  context.scale(scale, scale)
  context.translate(-section.canvasWidth / 2, -section.canvasHeight / 2)

  drawSectionWall(context, section, layout, (cell, cellRect) => {
    const batch = byCell.get(cell.index) ?? null

    if (batch !== null && frame.time >= batch.end) {
      const assetKey = toMediaAssetKey(batch.clip.source, 'clip')
      const finished = frame.finishedFrames.get(assetKey) ?? null
      drawFrameCell(context, cellRect, () => {
        if (finished !== null) drawFilled(context, finished, cellRect)
      })
      return
    }

    if (batch !== null && frame.time >= batch.start) {
      const assetKey = toMediaAssetKey(batch.clip.source, 'clip')
      const playing =
        frame.batchFrame !== null && frame.batchAssetKey === assetKey ? frame.batchFrame : null
      drawFrameCell(context, cellRect, () => {
        if (playing !== null) drawFilled(context, playing, cellRect)
      })
      return
    }

    const image = cell.cardUrl === null ? null : (frame.cards.get(cell.cardUrl) ?? null)
    drawTravelerCard(context, cellRect, image)
  })

  context.restore()
}

export function renderFrame(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: FrameContext,
): void {
  const layout = progressFrame(frame.contentSize, frame.progressBarPlacement)

  context.save()
  context.translate(layout.content.x, layout.content.y)
  renderContentFrame(context, {
    ...frame,
    size: { width: layout.content.width, height: layout.content.height },
  })
  context.restore()

  if (layout.band !== null) {
    drawProgressBand(context, layout.band, frame.timeline, frame.time)
  }
}
