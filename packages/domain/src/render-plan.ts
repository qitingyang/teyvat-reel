import { CELL_HEIGHT, CELL_WIDTH } from './composition'
import type { Element } from './library'
import type { ProgressBarPlacement, ProgressFrame, FrameRect } from './progress-bar'
import type { CardCrop } from './project'

/** 最终成片中的像素矩形；只描述输出画面，不携带任何平台资源地址。 */
export interface RenderRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RenderCell {
  index: number
  cardFile: string | null
  cardSourceFile: string | null
  cardCrop: CardCrop | null
  rect: RenderRect
}

export interface RenderProgressSegment {
  element: Element | null
  start: number
  end: number
}

export interface RenderOpening {
  start: 0
  duration: number
  entrance: number
  cellStarts: number[]
  wallRect: RenderRect
  cells: RenderCell[]
}

export interface RenderBatch {
  clipAssetId: string
  voiceAssetId: string | null
  start: number
  duration: number
  clipDuration: number
  voiceDuration: number | null
  cellIndices: number[]
}

export interface RenderSection {
  element: Element
  start: number
  end: number
  duration: number
  introAssetId: string | null
  introDuration: number
  wallRect: RenderRect
  cells: RenderCell[]
  batches: RenderBatch[]
}

export interface RenderBgm {
  assetId: string
  start: 0
  duration: number
  sourceDuration: number
  loop: true
  fadeOutSeconds: number
  gainDb: number
}

/** 预览与导出共用；所有字段可序列化，并由桌面端和 Android 原生渲染器消费。 */
export interface CompositionRenderPlan {
  planVersion: 1
  width: number
  height: number
  fps: number
  videoBitrate: number
  h264Codec: string
  totalDuration: number
  gap: number
  progressBarPlacement: ProgressBarPlacement
  frame: Pick<ProgressFrame, 'content' | 'band'>
  progressSegments: RenderProgressSegment[]
  opening: RenderOpening | null
  sections: RenderSection[]
  bgm: RenderBgm | null
}

export interface RenderWallInput {
  canvasWidth: number
  canvasHeight: number
  columns: number
  rows: number
}

export interface RenderWallLayout {
  wallRect: RenderRect
  cellRects: RenderRect[]
}

/** 将逻辑网格映射到成片内容矩形，两端不得各自推导像素布局。 */
export function calculateRenderWall(
  wall: RenderWallInput,
  content: FrameRect,
  gap: number,
): RenderWallLayout {
  const scale = Math.min(content.width / wall.canvasWidth, content.height / wall.canvasHeight)
  const renderedWidth = wall.canvasWidth * scale
  const renderedHeight = wall.canvasHeight * scale
  const originX = content.x + (content.width - renderedWidth) / 2
  const originY = content.y + (content.height - renderedHeight) / 2
  const cellWidth = CELL_WIDTH * scale
  const cellHeight = CELL_HEIGHT * scale
  const cellGap = Math.max(0, gap) * scale
  const cellRects: RenderRect[] = []
  const capacity = Math.max(1, wall.columns) * Math.max(1, wall.rows)
  for (let index = 0; index < capacity; index += 1) {
    const column = index % wall.columns
    const row = Math.floor(index / wall.columns)
    cellRects.push({
      x: originX + column * (cellWidth + cellGap),
      y: originY + row * (cellHeight + cellGap),
      width: cellWidth,
      height: cellHeight,
    })
  }
  return {
    wallRect: {
      x: originX,
      y: originY,
      width: renderedWidth,
      height: renderedHeight,
    },
    cellRects,
  }
}
