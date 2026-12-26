import {
  ELEMENTS,
  bgmAssetId,
  clipAssetId,
  elementAssetId,
  elementOfCharacter,
  voiceAssetId,
  type MediaSource,
} from '@teyvat-reel/domain'
import type {
  TimelineElementMedia,
  TimelineMediaIndex,
  TimelineVoiceMedia,
} from '@teyvat-reel/domain'
import type { LibraryAsset, LibraryView } from '@teyvat-reel/platform-contracts'

function sourceOf(asset: LibraryAsset): MediaSource {
  if (asset.relativeRef !== null && asset.relativeRef.length > 0) {
    return { kind: 'pack', relativePath: asset.relativeRef }
  }
  return { kind: 'custom', characterId: asset.character ?? asset.id, revision: asset.id }
}

function usable(asset: LibraryAsset): boolean {
  return asset.available === true
}

/** 共享层只接收中立索引，不接收 URI、路径或原生句柄。 */
export function buildMobileMediaIndex(
  view: LibraryView,
  bgmFileName: string | null,
): TimelineMediaIndex {
  const items = view.items.filter(usable)
  const clips = items.filter((item) => item.kind === 'clip')
  const voices = items.filter((item) => item.kind === 'voice')
  const timelineVoices: TimelineVoiceMedia[] = []
  for (const clip of clips) {
    const character = clip.character ?? clip.label
    const voice = voices.find((candidate) => (candidate.character ?? candidate.label) === character)
    if (voice === undefined) continue
    const voiceSource = sourceOf(voice)
    timelineVoices.push({
      key: character,
      assetId: voiceAssetId(voiceSource),
      character,
      source: voiceSource,
      duration: voice.durationSeconds ?? 0,
    })
  }
  const elements: TimelineElementMedia[] = []
  for (const element of ELEMENTS) {
    const asset = items.find(
      (candidate) =>
        candidate.kind === 'element' &&
        (candidate.group === element ||
          elementOfCharacter(candidate.label) === element ||
          candidate.label.startsWith(element)),
    )
    elements.push({
      element,
      assetId: asset === undefined ? null : elementAssetId(element),
      duration: asset?.durationSeconds ?? null,
    })
  }
  let bgm: TimelineMediaIndex['bgm'] = null
  if (bgmFileName !== null && bgmFileName.length > 0) {
    const asset = items.find(
      (candidate) =>
        candidate.kind === 'bgm' &&
        (candidate.label === bgmFileName ||
          candidate.relativeRef === bgmFileName ||
          candidate.id === bgmFileName),
    )
    bgm = {
      fileName: bgmFileName,
      assetId: asset === undefined ? null : bgmAssetId(bgmFileName),
      duration: asset?.durationSeconds ?? null,
    }
  }
  return {
    clips: clips.map((clip) => {
      const character = clip.character ?? clip.label
      const source = sourceOf(clip)
      return {
        key: character,
        assetId: clipAssetId(source),
        character,
        source,
        duration: clip.durationSeconds,
      }
    }),
    voices: timelineVoices,
    elements,
    bgm,
  }
}
