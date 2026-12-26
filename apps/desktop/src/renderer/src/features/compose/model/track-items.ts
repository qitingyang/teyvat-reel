import type { Timeline } from '@shared/domain/composition'
import { toMediaAssetKey } from '@shared/domain/asset-url'
import type { Element } from '@shared/domain/library'
import type { BgmSelection } from '@renderer/core/audio/tracks'

export type TrackKind = 'opening' | 'intro' | 'batch' | 'audio' | 'bgm'

export interface TrackItem {
  key: string
  element: Element | null
  label: string
  meta: string
  start: number
  duration: number
  kind: TrackKind
  sourceKey: string | null
}

export function isTrackItemActive(item: TrackItem, time: number): boolean {
  return time >= item.start && time < item.start + item.duration
}

export function buildTrackItems(
  timeline: Timeline | null,
  bgm: BgmSelection | null = null,
): TrackItem[] {
  if (timeline === null) return []

  const items: TrackItem[] = []
  const opening = timeline.opening
  if (opening !== null) {
    items.push({
      key: 'opening',
      element: null,
      label: '旅行者名片',
      meta: `${opening.cells.length} 格 · ${opening.duration.toFixed(2)}s`,
      start: 0,
      duration: opening.duration,
      kind: 'opening',
      sourceKey: null,
    })
  }

  let start = opening?.duration ?? 0

  for (const section of timeline.sections) {
    const introDuration = section.introDuration

    items.push({
      key: `${section.element}-intro`,
      element: section.element,
      label: `${section.element}转场`,
      meta: introDuration > 0 ? `${introDuration.toFixed(2)}s` : '未添加',
      start,
      duration: introDuration,
      kind: 'intro',
      sourceKey: null,
    })

    for (const batch of section.batches) {
      const cells = batch.cellIndices.length
      const clipAssetKey = toMediaAssetKey(batch.clip.source, 'clip')
      const audioAssetKey =
        batch.voice === null ? null : toMediaAssetKey(batch.voice.source, 'voice')
      items.push({
        key: `batch:${section.element}:${clipAssetKey}`,
        element: section.element,
        label: batch.character,
        meta: `${cells} 格 · ${batch.duration.toFixed(2)}s`,
        start: batch.start,
        duration: batch.duration,
        kind: 'batch',
        sourceKey: null,
      })
      items.push({
        key: `audio:${section.element}:${audioAssetKey ?? clipAssetKey}`,
        element: section.element,
        label: batch.character,
        meta: batch.voice === null ? `同批 ${cells} 格 · 无语音` : `同批 ${cells} 格 · 语音`,
        start: batch.start,
        duration: batch.duration,
        kind: 'audio',
        sourceKey: audioAssetKey,
      })
    }

    start += section.duration
  }

  if (bgm !== null && timeline.sections.length > 0) {
    items.push({
      key: 'bgm',
      element: timeline.sections[0].element,
      label: `BGM · ${bgm.fileName}`,
      meta: `循环 · ${bgm.gainDb} dB · 结尾淡出`,
      start: 0,
      duration: timeline.totalDuration,
      kind: 'bgm',
      sourceKey: `bgm:${bgm.fileName}`,
    })
  }

  return items
}
