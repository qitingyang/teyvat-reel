import type {
  Timeline,
  TimelineBatch,
  TimelineCell,
  TimelineSection,
} from '@shared/domain/composition'
import { toCardUrl } from '@shared/domain/asset-url'
import { ELEMENTS, type Element, type LibrarySnapshot } from '@shared/domain/library'
import {
  resolveElementOrder,
  resolveOrder,
  type Project,
  type Traveler,
} from '@shared/domain/project'

export function canReuseTimeline(
  previous: Project,
  next: Project,
  previousLibrary: LibrarySnapshot,
  nextLibrary: LibrarySnapshot,
): boolean {
  if (previousLibrary !== nextLibrary) return false
  if (previous.gap !== next.gap) return false
  if (previous.bgm !== next.bgm || previous.bgmGainDb !== next.bgmGainDb) return false
  if (
    previous.layout.columns !== next.layout.columns ||
    previous.layout.rows !== next.layout.rows ||
    previous.travelers.length !== next.travelers.length
  ) {
    return false
  }

  const previousById = new Map(previous.travelers.map((traveler) => [traveler.id, traveler]))
  for (const traveler of next.travelers) {
    const before = previousById.get(traveler.id)
    if (before === undefined) return false
    if (
      ELEMENTS.some((element) => (before.picks[element] ?? '') !== (traveler.picks[element] ?? ''))
    ) {
      return false
    }
  }
  return true
}

function sameOrder(
  previous: readonly string[] | undefined,
  next: readonly string[] | undefined,
): boolean {
  const left = previous ?? []
  const right = next ?? []
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function audioInputsChanged(previous: Project, next: Project): boolean {
  if (previous.bgm !== next.bgm || previous.bgmGainDb !== next.bgmGainDb) return true
  if (previous.travelers.length !== next.travelers.length) return true

  const previousById = new Map(previous.travelers.map((traveler) => [traveler.id, traveler]))
  for (const traveler of next.travelers) {
    const before = previousById.get(traveler.id)
    if (before === undefined) return true
    if (
      ELEMENTS.some((element) => (before.picks[element] ?? '') !== (traveler.picks[element] ?? ''))
    ) {
      return true
    }
  }

  const previousElements = resolveElementOrder(previous.elementOrder)
  const nextElements = resolveElementOrder(next.elementOrder)
  if (previousElements.some((element, index) => element !== nextElements[index])) return true
  return ELEMENTS.some((element) => !sameOrder(previous.order[element], next.order[element]))
}

type BatchOrderResult = 'unchanged' | 'updated' | 'mismatch'

function recomputeTimelineTimings(timeline: Timeline): void {
  let cursor = timeline.opening?.duration ?? 0
  for (const section of timeline.sections) {
    let sectionCursor = cursor + section.introDuration
    for (const batch of section.batches) {
      batch.start = sectionCursor
      sectionCursor += batch.duration
      batch.end = sectionCursor
    }
    section.duration = sectionCursor - cursor
    cursor = sectionCursor
  }
  timeline.totalDuration = cursor
}

export function applyBatchOrder(timeline: Timeline, order: Project['order']): BatchOrderResult {
  const plans: { section: TimelineSection; batches: TimelineBatch[] }[] = []
  let changed = false

  for (const section of timeline.sections) {
    const byCharacter = new Map<string, TimelineBatch>()
    for (const batch of section.batches) {
      if (byCharacter.has(batch.characterKey)) return 'mismatch'
      byCharacter.set(batch.characterKey, batch)
    }

    const counts = new Map(
      [...byCharacter].map(
        ([characterKey, batch]) => [characterKey, batch.cellIndices.length] as const,
      ),
    )
    const names = new Map(
      [...byCharacter].map(([characterKey, batch]) => [characterKey, batch.character] as const),
    )
    const target = resolveOrder(order[section.element], counts, names)
    if (target.length !== byCharacter.size) return 'mismatch'

    const batches: TimelineBatch[] = []
    for (const characterKey of target) {
      const batch = byCharacter.get(characterKey)
      if (batch === undefined) return 'mismatch'
      batches.push(batch)
    }

    if (!changed) {
      changed = target.some(
        (characterKey, index) => characterKey !== section.batches[index]?.characterKey,
      )
    }
    plans.push({ section, batches })
  }

  if (!changed) return 'unchanged'

  for (const { section, batches } of plans) section.batches = batches
  recomputeTimelineTimings(timeline)
  return 'updated'
}

export function applyElementOrder(
  timeline: Timeline,
  elementOrder: Project['elementOrder'],
): BatchOrderResult {
  const byElement = new Map<Element, TimelineSection>()
  for (const section of timeline.sections) {
    if (byElement.has(section.element)) return 'mismatch'
    byElement.set(section.element, section)
  }

  const sections: TimelineSection[] = []
  for (const element of resolveElementOrder(elementOrder)) {
    const section = byElement.get(element)
    if (section !== undefined) sections.push(section)
  }
  if (sections.length !== timeline.sections.length) return 'mismatch'
  if (sections.every((section, index) => section === timeline.sections[index])) {
    return 'unchanged'
  }

  timeline.sections = sections
  recomputeTimelineTimings(timeline)
  return 'updated'
}

function indicesByCharacter(
  cells: readonly TimelineCell[],
  section: TimelineSection,
): Map<string, number[]> {
  const result = new Map<string, number[]>()
  for (const cell of cells) {
    const characterKey = (cell.traveler.picks[section.element] ?? '').trim()
    if (characterKey === '') continue
    const indices = result.get(characterKey)
    if (indices === undefined) result.set(characterKey, [cell.index])
    else indices.push(cell.index)
  }
  return result
}

type CellSyncResult = 'unchanged' | 'updated' | 'mismatch'

function sameCell(
  cell: TimelineCell,
  traveler: Traveler,
  index: number,
  projectId: string,
): boolean {
  const cardUrl = traveler.card === null ? null : toCardUrl(projectId, traveler.card)
  return (
    cell.index === index &&
    cell.traveler.id === traveler.id &&
    cell.traveler.name === traveler.name &&
    cell.traveler.card === traveler.card &&
    cell.cardUrl === cardUrl &&
    ELEMENTS.every(
      (element) => (cell.traveler.picks[element] ?? '') === (traveler.picks[element] ?? ''),
    )
  )
}

export function applyTravelerCells(
  timeline: Timeline,
  projectId: string,
  travelers: readonly Traveler[],
): CellSyncResult {
  const cellArrays = new Set<TimelineCell[]>()
  if (timeline.opening !== null) cellArrays.add(timeline.opening.cells)
  for (const section of timeline.sections) cellArrays.add(section.cells)
  for (const cells of cellArrays) {
    if (cells.length !== travelers.length) return 'mismatch'
  }

  const nextCells: TimelineCell[] = travelers.map((traveler, index) => ({
    traveler,
    index,
    cardUrl: traveler.card === null ? null : toCardUrl(projectId, traveler.card),
  }))

  const sectionIndices = new Map<TimelineSection, Map<string, number[]>>()
  for (const section of timeline.sections) {
    const indices = indicesByCharacter(nextCells, section)
    for (const batch of section.batches) {
      if (!indices.has(batch.characterKey)) return 'mismatch'
    }
    sectionIndices.set(section, indices)
  }

  let changed = false
  for (const cells of cellArrays) {
    if (cells.some((cell, index) => !sameCell(cell, travelers[index], index, projectId))) {
      changed = true
      break
    }
  }
  if (!changed) return 'unchanged'

  for (const cells of cellArrays) {
    cells.splice(0, cells.length, ...nextCells)
  }
  for (const section of timeline.sections) {
    const indices = sectionIndices.get(section)
    if (indices === undefined) return 'mismatch'
    for (const batch of section.batches) {
      batch.cellIndices = indices.get(batch.characterKey) ?? []
    }
  }
  return 'updated'
}
