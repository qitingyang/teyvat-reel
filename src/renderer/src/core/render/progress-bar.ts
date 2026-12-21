import type { Timeline } from '@shared/domain/composition'
import type { Element } from '@shared/domain/library'
import { progressBarSegments } from '@shared/domain/progress-bar'
import type { Rect } from './layout'

type DrawingContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

interface SegmentSpan {
  element: Element | null
  left: number
  right: number
}

interface ElementSpan {
  element: Element
  left: number
  right: number
}

const TRACK_COLOR = '#333333'
const FILL_COLOR = '#6e6e6e'
const DIVIDER_COLOR = '#eceff3'
const LABEL_COLOR = '#f2f5f9'
const LABEL_OUTLINE_COLOR = '#101319'
const LABEL_OUTLINE_RATIO = 0.14
const FONT_FAMILY = 'Noto Sans SC'
const FONT_WEIGHT = 700
const FONT_SAMPLE = '水火风雷草冰岩'
const FONT_UNAVAILABLE_MESSAGE = '进度条字体不可用，请重新安装应用后再试。'

let fontLoad: Promise<void> | null = null

export function loadProgressBarFont(): Promise<void> {
  fontLoad ??= document.fonts
    .load(`${FONT_WEIGHT} 16px "${FONT_FAMILY}"`, FONT_SAMPLE)
    .catch((cause: unknown) => {
      throw new Error(FONT_UNAVAILABLE_MESSAGE, { cause })
    })
    .then(() => {
      if (!document.fonts.check(`${FONT_WEIGHT} 16px "${FONT_FAMILY}"`, FONT_SAMPLE)) {
        throw new Error(FONT_UNAVAILABLE_MESSAGE)
      }
    })
  return fontLoad
}

export function drawProgressBand(
  context: DrawingContext,
  rect: Rect,
  timeline: Timeline,
  time: number,
): void {
  const { x, y, width, height } = rect
  const segments = progressBarSegments(timeline)
  const duration = timeline.totalDuration

  context.save()
  context.beginPath()
  context.rect(x, y, width, height)
  context.clip()

  if (segments.length === 0 || duration <= 0) {
    context.restore()
    return
  }

  // 图层自下而上：轨道、已播放填充、分段刻度、元素名
  context.fillStyle = TRACK_COLOR
  context.fillRect(x, y, width, height)

  const progress = Math.min(1, Math.max(0, time / duration))
  const progressX = x + width * progress
  if (progressX > x) {
    context.fillStyle = FILL_COLOR
    context.fillRect(x, y, progressX - x, height)
  }

  const boundaries = [
    x,
    ...segments
      .slice(0, -1)
      .map((segment) => Math.min(x + width, x + Math.round((segment.end / duration) * width))),
    x + width,
  ]

  const dividerWidth = Math.max(3, Math.round(width * 0.0018))
  context.fillStyle = DIVIDER_COLOR
  for (let index = 1; index < segments.length; index += 1) {
    const boundary = boundaries[index]
    if (boundary === undefined || boundary <= x || boundary >= x + width) continue
    context.fillRect(boundary - dividerWidth / 2, y, dividerWidth, height)
  }

  const spans = segments.map((segment, index): SegmentSpan | null => {
    const start = boundaries[index]
    const end = boundaries[index + 1]
    if (start === undefined || end === undefined) return null
    return {
      element: segment.element,
      left: start,
      right: end,
    }
  })

  const elementSpans = spans.filter(
    (span): span is ElementSpan => span !== null && span.element !== null,
  )
  if (elementSpans.length > 0) {
    const narrowest = Math.min(...elementSpans.map((span) => span.right - span.left))
    const size = Math.max(8, Math.round(height * 0.48))
    context.font = `${FONT_WEIGHT} ${size}px "${FONT_FAMILY}"`
    const ratio =
      Math.max(...elementSpans.map((span) => context.measureText(span.element).width)) / size
    const fontSize = Math.max(
      8,
      Math.min(
        size,
        Math.floor((narrowest - dividerWidth * 2) / (ratio + LABEL_OUTLINE_RATIO * 2)),
      ),
    )
    context.font = `${FONT_WEIGHT} ${fontSize}px "${FONT_FAMILY}"`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.lineJoin = 'round'
    context.lineWidth = Math.max(1, fontSize * LABEL_OUTLINE_RATIO)
    context.strokeStyle = LABEL_OUTLINE_COLOR
    context.fillStyle = LABEL_COLOR
    const labelY = y + height / 2
    for (const span of elementSpans) {
      context.save()
      context.beginPath()
      context.rect(span.left, y, span.right - span.left, height)
      context.clip()
      const center = (span.left + span.right) / 2
      context.strokeText(span.element, center, labelY)
      context.fillText(span.element, center, labelY)
      context.restore()
    }
  }

  context.restore()
}
