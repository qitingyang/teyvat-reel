import type { ClipRef, Element, VoiceRef } from './library'
import type { Traveler } from './project'
import { DEFAULT_GAP, MAX_GAP, MIN_GAP } from './layout'

export const CELL_WIDTH = 320
export const CELL_HEIGHT = 180
export { DEFAULT_GAP, MAX_GAP, MIN_GAP } from './layout'

export const DEFAULT_COMPOSITION: CompositionOptions = {
  cellWidth: CELL_WIDTH,
  cellHeight: CELL_HEIGHT,
  gap: DEFAULT_GAP,
}

export interface CompositionOptions {
  cellWidth: number
  cellHeight: number
  gap: number
}

export interface TimelineCell {
  traveler: Traveler
  index: number
  cardUrl: string | null
}

export const OPENING_ENTRANCE_SECONDS = 0.9
export const OPENING_DURATION_SECONDS = 9.8
export const OPENING_HOLD_SECONDS = 1
export const OPENING_ROW_MODE_ABOVE = 24
export const OPENING_ENTRANCE_DISTANCE = 40

export interface TimelineOpening {
  entrance: number
  cellStarts: number[]
  duration: number
  cells: TimelineCell[]
  columns: number
  rows: number
  canvasWidth: number
  canvasHeight: number
}

export function openingCellStarts(count: number, columns: number): number[] {
  const safeColumns = Math.max(1, columns)
  const byRow = count > OPENING_ROW_MODE_ABOVE
  const groups = byRow ? Math.ceil(count / safeColumns) : count
  const span = OPENING_DURATION_SECONDS - OPENING_ENTRANCE_SECONDS - OPENING_HOLD_SECONDS
  const stagger = span / Math.max(1, groups - 1)
  return Array.from(
    { length: count },
    (_, index) =>
      Math.round((byRow ? Math.floor(index / safeColumns) : index) * stagger * 1e6) / 1e6,
  )
}

export interface TimelineBatch {
  element: Element
  characterKey: string
  character: string
  clip: ClipRef
  voice: VoiceRef | null
  clipDuration: number
  duration: number
  start: number
  end: number
  cellIndices: number[]
}

export interface TimelineSection {
  element: Element
  introUrl: string | null
  introDuration: number
  cells: TimelineCell[]
  batches: TimelineBatch[]
  duration: number
  columns: number
  rows: number
  canvasWidth: number
  canvasHeight: number
}

export interface Timeline {
  gap: number
  opening: TimelineOpening | null
  sections: TimelineSection[]
  totalDuration: number
}

export function clampGap(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GAP
  return Math.min(MAX_GAP, Math.max(MIN_GAP, Math.round(value)))
}

export function reflowTimelineGap(timeline: Timeline, gap: number): number {
  const next = clampGap(gap)
  if (timeline.gap === next) return next

  timeline.gap = next
  if (timeline.opening !== null) {
    const size = canvasSize(timeline.opening.columns, timeline.opening.rows, {
      ...DEFAULT_COMPOSITION,
      gap: next,
    })
    timeline.opening.canvasWidth = size.width
    timeline.opening.canvasHeight = size.height
  }
  for (const section of timeline.sections) {
    const size = canvasSize(section.columns, section.rows, {
      ...DEFAULT_COMPOSITION,
      gap: next,
    })
    section.canvasWidth = size.width
    section.canvasHeight = size.height
  }
  return next
}

export function canvasSize(
  columns: number,
  rows: number,
  options: CompositionOptions,
): { width: number; height: number } {
  return {
    width: columns * options.cellWidth + (columns - 1) * options.gap,
    height: rows * options.cellHeight + (rows - 1) * options.gap,
  }
}
