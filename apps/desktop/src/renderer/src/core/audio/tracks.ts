import { bgmAssetId } from '@teyvat-reel/domain'
import type { Timeline } from '@shared/domain/composition'
import { toBgmUrl, toMediaAssetKey, toVoiceUrl } from '@shared/domain/asset-url'

export interface AudioClipPlacement {
  assetKey: string
  url: string
  start: number
  duration: number
  source: 'voice' | 'bgm'
  customCharacter: string | null
}

export interface TimelineAudioTrack {
  gainDb: number
  clips: AudioClipPlacement[]
  loop?: boolean
  fadeOutSeconds?: number
}

export interface BgmSelection {
  fileName: string
  gainDb: number
}

const BGM_FADE_OUT_SECONDS = 1.5

function buildBatchAudioTrack(timeline: Timeline | null): TimelineAudioTrack | null {
  if (timeline === null) return null

  const clips: AudioClipPlacement[] = []
  for (const section of timeline.sections) {
    for (const batch of section.batches) {
      const voice = batch.voice
      if (voice === null) continue
      clips.push({
        assetKey: toMediaAssetKey(voice.source, 'voice'),
        url: toVoiceUrl(voice.source),
        start: batch.start,
        duration: batch.duration,
        source: 'voice',
        customCharacter: voice.source.kind === 'custom' ? batch.character : null,
      })
    }
  }

  return {
    gainDb: 0,
    clips,
  }
}

function buildBgmAudioTrack(
  timeline: Timeline,
  bgm: BgmSelection | null,
): TimelineAudioTrack | null {
  if (bgm === null) return null
  return {
    gainDb: bgm.gainDb,
    loop: true,
    fadeOutSeconds: BGM_FADE_OUT_SECONDS,
    clips: [
      {
        assetKey: bgmAssetId(bgm.fileName),
        url: toBgmUrl(bgm.fileName),
        start: 0,
        duration: timeline.totalDuration,
        source: 'bgm',
        customCharacter: null,
      },
    ],
  }
}

export function buildAudioTracks(
  timeline: Timeline | null,
  bgm: BgmSelection | null = null,
): TimelineAudioTrack[] {
  if (timeline === null) return []
  const tracks: TimelineAudioTrack[] = []
  const batch = buildBatchAudioTrack(timeline)
  if (batch !== null) tracks.push(batch)
  const music = buildBgmAudioTrack(timeline, bgm)
  if (music !== null) tracks.push(music)
  return tracks
}

export function audioPlanSignature(
  timeline: Timeline,
  tracks: readonly TimelineAudioTrack[],
): string {
  return JSON.stringify({
    duration: timeline.totalDuration,
    tracks: tracks.map((track) => ({
      gainDb: track.gainDb,
      loop: track.loop ?? false,
      fadeOutSeconds: track.fadeOutSeconds ?? 0,
      clips: track.clips.map((clip) => ({
        assetKey: clip.assetKey,
        url: clip.url,
        start: clip.start,
        duration: clip.duration,
        source: clip.source,
      })),
    })),
  })
}
