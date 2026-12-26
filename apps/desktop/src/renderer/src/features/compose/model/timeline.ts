import { clipAssetId, elementAssetId, voiceAssetId } from '@teyvat-reel/domain/asset-identity'
import {
  type CompositionOptions,
  type Timeline,
  type TimelineBatch,
  type TimelineCell,
  type TimelineOpening,
  type TimelineSection,
} from '@shared/domain/composition'
import {
  buildTimeline as buildSharedTimeline,
  type TimelineBatchModel,
  type TimelineMediaIndex,
} from '@teyvat-reel/domain/timeline'
import { toCardUrl } from '@shared/domain/asset-url'
import {
  buildVoiceIndex,
  type ClipRef,
  type LibrarySnapshot,
  type VoiceRef,
} from '@shared/domain/library'
import type { Project } from '@shared/domain/project'

export function buildTimeline(
  projectId: string,
  project: Project,
  library: LibrarySnapshot,
  options: CompositionOptions,
): Timeline {
  const clipsByKey = new Map(library.clips.clips.map((clip) => [clip.key, clip] as const))
  const voicesByKey = buildVoiceIndex(library.voices)
  const introByElement = new Map(library.elements.map((asset) => [asset.element, asset] as const))
  const media: TimelineMediaIndex = {
    clips: library.clips.clips.map((clip) => ({
      key: clip.key,
      assetId: clipAssetId(clip.source),
      character: clip.character,
      source: clip.source,
      duration: clip.duration,
    })),
    voices: [...voicesByKey.values()].map((voice) => ({
      key: voice.key,
      assetId: voiceAssetId(voice.source),
      character: voice.character,
      source: voice.source,
      duration: voice.duration,
    })),
    elements: library.elements
      .filter((asset) => asset.url !== null)
      .map((asset) => ({
        element: asset.element,
        assetId: elementAssetId(asset.element),
        duration: asset.duration,
      })),
    bgm: null,
  }

  const model = buildSharedTimeline(project, media, options)
  const cells: TimelineCell[] = (model.opening?.cells ?? []).map((cell) => ({
    traveler: cell.traveler,
    index: cell.index,
    cardUrl: cell.traveler.card === null ? null : toCardUrl(projectId, cell.traveler.card),
  }))
  const opening: TimelineOpening | null =
    model.opening === null ? null : { ...model.opening, cells }
  const sections: TimelineSection[] = model.sections.map((section) => ({
    element: section.element,
    introUrl:
      section.introAssetId === null ? null : (introByElement.get(section.element)?.url ?? null),
    introDuration: section.introDuration,
    cells,
    batches: section.batches.map((batch) => toTimelineBatch(batch, clipsByKey, voicesByKey)),
    duration: section.duration,
    columns: section.columns,
    rows: section.rows,
    canvasWidth: section.canvasWidth,
    canvasHeight: section.canvasHeight,
  }))

  return { gap: model.gap, opening, sections, totalDuration: model.totalDuration }
}

function toTimelineBatch(
  batch: TimelineBatchModel,
  clipsByKey: ReadonlyMap<string, ClipRef>,
  voicesByKey: ReadonlyMap<string, VoiceRef>,
): TimelineBatch {
  const clip = clipsByKey.get(batch.clipKey)
  if (clip === undefined) {
    throw new Error('片段素材暂时无法使用，请重试。')
  }
  return {
    element: batch.element,
    characterKey: batch.characterKey,
    character: batch.character,
    clip,
    voice: batch.voiceKey === null ? null : (voicesByKey.get(batch.voiceKey) ?? null),
    clipDuration: batch.clipDuration,
    duration: batch.duration,
    start: batch.start,
    end: batch.end,
    cellIndices: batch.cellIndices,
  }
}
