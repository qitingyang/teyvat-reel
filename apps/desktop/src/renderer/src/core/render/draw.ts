import {
  OPENING_ENTRANCE_DISTANCE,
  type TimelineCell,
  type TimelineSection,
} from '@shared/domain/composition'
import type { Layout, Rect } from './layout'

export const BACKDROP = '#000000'
const CELL_BACKGROUND = '#1b1b1f'
export const WAITING_CARD_OVERLAY = 0.68

function drawCoverInRect(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  image: ImageBitmap | HTMLCanvasElement | OffscreenCanvas,
  rect: Rect,
): void {
  const rectRatio = rect.width / rect.height
  const imageRatio = image.width / image.height
  const sourceWidth = imageRatio > rectRatio ? image.height * rectRatio : image.width
  const sourceHeight = imageRatio > rectRatio ? image.height : image.width / rectRatio
  context.drawImage(
    image,
    (image.width - sourceWidth) / 2,
    (image.height - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    rect.x,
    rect.y,
    rect.width,
    rect.height,
  )
}

export function drawFrameCell(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cell: Rect,
  drawContent: (() => void) | null,
): void {
  context.fillStyle = CELL_BACKGROUND
  context.fillRect(cell.x, cell.y, cell.width, cell.height)

  if (drawContent !== null) {
    context.save()
    context.beginPath()
    context.rect(cell.x, cell.y, cell.width, cell.height)
    context.clip()
    drawContent()
    context.restore()
  }
}

export function drawTravelerCard(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cell: Rect,
  image: ImageBitmap | null,
): void {
  context.fillStyle = CELL_BACKGROUND
  context.fillRect(cell.x, cell.y, cell.width, cell.height)
  if (image === null) return

  context.save()
  context.beginPath()
  context.rect(cell.x, cell.y, cell.width, cell.height)
  context.clip()
  drawCoverInRect(context, image, cell)
  context.fillStyle = `rgba(0, 0, 0, ${WAITING_CARD_OVERLAY})`
  context.fillRect(cell.x, cell.y, cell.width, cell.height)
  context.restore()
}

export function drawEnteringCard(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cell: Rect,
  image: ImageBitmap | null,
  progress: number,
): void {
  if (progress <= 0) return

  const eased = 1 - (1 - progress) ** 3
  context.save()
  context.globalAlpha = eased
  if (image === null) {
    context.fillStyle = CELL_BACKGROUND
    context.fillRect(cell.x, cell.y, cell.width, cell.height)
  } else {
    context.beginPath()
    context.rect(cell.x, cell.y, cell.width, cell.height)
    context.clip()
    drawCoverInRect(context, image, {
      ...cell,
      y: cell.y + (1 - eased) * OPENING_ENTRANCE_DISTANCE,
    })
  }
  context.restore()
}

export function drawSectionWall(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  section: TimelineSection,
  layout: Layout,
  drawCell: (cell: TimelineCell, cellRect: Rect) => void,
): void {
  context.fillStyle = BACKDROP
  context.fillRect(0, 0, layout.canvas.width, layout.canvas.height)

  section.cells.forEach((cell, index) => {
    drawCell(cell, layout.cells[index])
  })
}
