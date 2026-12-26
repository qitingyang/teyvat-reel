import {
  OPENING_DURATION_SECONDS,
  OPENING_ENTRANCE_SECONDS,
  canvasSize,
  openingCellStarts,
  type CompositionOptions,
} from './composition'
import type { Element, MediaSource } from './library'
import { resolveElementOrder, resolveOrder, type Project, type Traveler } from './project'

/** 中立媒体索引；不得携带 URL、URI、路径或原生句柄。 */
export interface TimelineClipMedia {
  key: string
  assetId: string
  character: string
  source: MediaSource
  duration: number | null
}

export interface TimelineVoiceMedia {
  key: string
  assetId: string
  character: string
  source: MediaSource
  duration: number
}

export interface TimelineElementMedia {
  element: Element
  assetId: string | null
  duration: number | null
}

export interface TimelineBgmMedia {
  fileName: string
  assetId: string | null
  duration: number | null
}

export interface TimelineMediaIndex {
  clips: readonly TimelineClipMedia[]
  voices: readonly TimelineVoiceMedia[]
  elements: readonly TimelineElementMedia[]
  bgm: TimelineBgmMedia | null
}

export interface TimelineCellModel {
  traveler: Traveler
  index: number
}

export interface TimelineOpeningModel {
  entrance: number
  cellStarts: number[]
  duration: number
  cells: TimelineCellModel[]
  columns: number
  rows: number
  canvasWidth: number
  canvasHeight: number
}

export interface TimelineBatchModel {
  element: Element
  characterKey: string
  character: string
  clipKey: string
  clipAssetId: string
  voiceKey: string | null
  voiceAssetId: string | null
  voiceDuration: number | null
  clipDuration: number
  duration: number
  start: number
  end: number
  cellIndices: number[]
}

export interface TimelineSectionModel {
  element: Element
  introAssetId: string | null
  introDuration: number
  cells: TimelineCellModel[]
  batches: TimelineBatchModel[]
  duration: number
  columns: number
  rows: number
  canvasWidth: number
  canvasHeight: number
}

export interface TimelineModel {
  gap: number
  opening: TimelineOpeningModel | null
  sections: TimelineSectionModel[]
  totalDuration: number
}

function clipDurationOf(clip: TimelineClipMedia): number {
  const duration = clip.duration
  if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) {
    throw new Error(`无法打开角色「${clip.character}」的片段，请检查素材包后重试。`)
  }
  return duration
}

/** 两端共用批次顺序：开场 → 元素 → 角色；平台展示字段由适配层补充。 */
export function buildTimeline(
  project: Project,
  media: TimelineMediaIndex,
  options: CompositionOptions,
): TimelineModel {
  if (project.travelers.length === 0) {
    return { gap: options.gap, opening: null, sections: [], totalDuration: 0 }
  }

  const { columns, rows } = project.layout
  const size = canvasSize(columns, rows, options)
  const cells: TimelineCellModel[] = project.travelers.map((traveler, index) => ({
    traveler,
    index,
  }))
  const cellStarts = openingCellStarts(cells.length, columns)
  const lastStart = cellStarts[cellStarts.length - 1] ?? 0
  const hold =
    Math.round((OPENING_DURATION_SECONDS - lastStart - OPENING_ENTRANCE_SECONDS) * 1e6) / 1e6
  const opening: TimelineOpeningModel = {
    entrance: OPENING_ENTRANCE_SECONDS,
    cellStarts,
    duration: lastStart + OPENING_ENTRANCE_SECONDS + hold,
    cells,
    columns,
    rows,
    canvasWidth: size.width,
    canvasHeight: size.height,
  }

  const clipsByCharacter = new Map(media.clips.map((clip) => [clip.key, clip]))
  const characterNames = new Map(media.clips.map((clip) => [clip.key, clip.character] as const))
  const voices = new Map(media.voices.map((voice) => [voice.key, voice]))
  const introByElement = new Map(media.elements.map((asset) => [asset.element, asset]))

  const sections: TimelineSectionModel[] = []
  let cursor = opening.duration

  for (const element of resolveElementOrder(project.elementOrder)) {
    const cellIndices = new Map<string, number[]>()
    for (const cell of cells) {
      const characterKey = (cell.traveler.picks[element] ?? '').trim()
      if (characterKey === '') continue
      const indices = cellIndices.get(characterKey) ?? []
      indices.push(cell.index)
      cellIndices.set(characterKey, indices)
    }
    if (cellIndices.size === 0) continue

    const counts = new Map(
      [...cellIndices].map(([characterKey, indices]) => [characterKey, indices.length] as const),
    )
    const order = resolveOrder(project.order[element], counts, characterNames)
    const intro = introByElement.get(element)
    const introAssetId = intro?.assetId ?? null
    const introDuration = introAssetId === null ? 0 : (intro?.duration ?? 0)
    const batches: TimelineBatchModel[] = []
    let sectionCursor = cursor + introDuration

    for (const characterKey of order) {
      const clip = clipsByCharacter.get(characterKey)
      if (clip === undefined) {
        throw new Error(`缺少「${element}」元素的角色素材：${characterKey}，请重新选择角色。`)
      }
      const clipDuration = clipDurationOf(clip)
      const voice = voices.get(characterKey) ?? null
      const duration = Math.max(clipDuration, voice?.duration ?? 0)
      const start = sectionCursor
      const end = start + duration
      batches.push({
        element,
        characterKey: clip.key,
        character: clip.character,
        clipKey: clip.key,
        clipAssetId: clip.assetId,
        voiceKey: voice?.key ?? null,
        voiceAssetId: voice?.assetId ?? null,
        voiceDuration: voice?.duration ?? null,
        clipDuration,
        duration,
        start,
        end,
        cellIndices: cellIndices.get(characterKey) ?? [],
      })
      sectionCursor = end
    }

    const duration = sectionCursor - cursor
    sections.push({
      element,
      introAssetId,
      introDuration,
      cells,
      batches,
      duration,
      columns,
      rows,
      canvasWidth: size.width,
      canvasHeight: size.height,
    })
    cursor = sectionCursor
  }

  return { gap: options.gap, opening, sections, totalDuration: cursor }
}
