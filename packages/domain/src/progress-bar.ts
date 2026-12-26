import type { Element } from './library'

export const PROGRESS_BAR_PLACEMENTS = ['off', 'top', 'bottom'] as const
export type ProgressBarPlacement = (typeof PROGRESS_BAR_PLACEMENTS)[number]
export const DEFAULT_PROGRESS_BAR_PLACEMENT: ProgressBarPlacement = 'off'

export interface FrameSize {
  width: number
  height: number
}

export interface FrameRect extends FrameSize {
  x: number
  y: number
}

export interface ProgressFrame {
  width: number
  height: number
  content: FrameRect
  band: FrameRect | null
}

export interface ProgressBarSegment {
  element: Element | null
  end: number
}

/** 只需要时长和元素顺序；桌面时间线与中立时间线都能直接传入。 */
export interface ProgressTimeline {
  opening: { duration: number } | null
  sections: readonly { element: Element; duration: number }[]
}

function evenUp(value: number): number {
  return Math.ceil(value / 2) * 2
}

export function progressBandHeight(width: number, height: number): number {
  return Math.max(40, evenUp(Math.round(Math.min(width, height) * 0.05)))
}

export function progressFrame(size: FrameSize, placement: ProgressBarPlacement): ProgressFrame {
  const width = Math.max(1, Math.round(size.width))
  const height = Math.max(1, Math.round(size.height))
  if (placement === 'off') {
    return {
      width,
      height,
      content: { x: 0, y: 0, width, height },
      band: null,
    }
  }

  const bandHeight = progressBandHeight(width, height)
  if (placement === 'top') {
    return {
      width,
      height: height + bandHeight,
      content: { x: 0, y: bandHeight, width, height },
      band: { x: 0, y: 0, width, height: bandHeight },
    }
  }
  return {
    width,
    height: height + bandHeight,
    content: { x: 0, y: 0, width, height },
    band: { x: 0, y: height, width, height: bandHeight },
  }
}

export function progressBarSegments(timeline: ProgressTimeline): ProgressBarSegment[] {
  const segments: ProgressBarSegment[] = []
  let cursor = 0
  if (timeline.opening !== null) {
    cursor = timeline.opening.duration
    segments.push({ element: null, end: cursor })
  }
  for (const section of timeline.sections) {
    segments.push({ element: section.element, end: cursor + section.duration })
    cursor += section.duration
  }
  return segments
}

export function calculateProgressSegments(timeline: ProgressTimeline): ProgressBarSegment[] {
  return progressBarSegments(timeline)
}
