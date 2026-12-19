import {
  OPENING_DURATION_SECONDS,
  OPENING_ENTRANCE_SECONDS,
  canvasSize,
  openingCellStarts,
  type CompositionOptions,
  type Timeline,
  type TimelineBatch,
  type TimelineCell,
  type TimelineOpening,
  type TimelineSection,
} from '@shared/domain/composition'
import { toCardUrl } from '@shared/domain/asset-url'
import { describeCustomCharacter } from '@shared/domain/custom-library'
import {
  buildVoiceIndex,
  type ClipRef,
  type ElementAsset,
  type LibrarySnapshot,
} from '@shared/domain/library'
import { resolveElementOrder, resolveOrder, type Project } from '@shared/domain/project'

export function buildTimeline(
  projectId: string,
  project: Project,
  library: LibrarySnapshot,
  options: CompositionOptions,
): Timeline {
  if (project.travelers.length === 0) {
    return { gap: options.gap, opening: null, sections: [], totalDuration: 0 }
  }

  const { columns, rows } = project.layout
  const size = canvasSize(columns, rows, options)
  const cells: TimelineCell[] = project.travelers.map((traveler, index) => ({
    traveler,
    index,
    cardUrl: traveler.card === null ? null : toCardUrl(projectId, traveler.card),
  }))
  const cellStarts = openingCellStarts(cells.length, columns)
  const lastStart = cellStarts[cellStarts.length - 1] ?? 0
  const hold =
    Math.round((OPENING_DURATION_SECONDS - lastStart - OPENING_ENTRANCE_SECONDS) * 1e6) / 1e6
  const opening: TimelineOpening = {
    entrance: OPENING_ENTRANCE_SECONDS,
    cellStarts,
    duration: lastStart + OPENING_ENTRANCE_SECONDS + hold,
    cells,
    columns,
    rows,
    canvasWidth: size.width,
    canvasHeight: size.height,
  }

  const clipsByCharacter = new Map(library.clips.clips.map((clip) => [clip.key, clip]))
  const characterNames = new Map(
    library.clips.clips.map((clip) => [clip.key, clip.character] as const),
  )
  const voices = buildVoiceIndex(library.voices)
  const introByElement = new Map<ElementAsset['element'], ElementAsset>(
    library.elements.map((asset) => [asset.element, asset]),
  )
  const sections: TimelineSection[] = []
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
    const introUrl = intro?.url ?? null
    const introDuration = introUrl === null ? 0 : (intro?.duration ?? 0)
    const batches: TimelineBatch[] = []
    let sectionCursor = cursor + introDuration

    for (const characterKey of order) {
      const clip = clipsByCharacter.get(characterKey)
      if (clip === undefined) {
        const custom = describeCustomCharacter(characterKey, library.custom)
        const label = custom === null ? characterKey : (custom.name ?? '自定义角色')
        throw new Error(`缺少「${element}」元素的角色素材：${label}，请重新选择角色。`)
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
        clip,
        voice,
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
      introUrl,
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

function clipDurationOf(clip: ClipRef): number {
  if (clip.duration === null) {
    throw new Error(`无法打开角色「${clip.character}」的片段，请检查素材包后重试。`)
  }
  return clip.duration
}
