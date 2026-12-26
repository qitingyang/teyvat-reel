import { clipAssetId, voiceAssetId } from '@teyvat-reel/domain'
import { CUSTOM_CHARACTER_ID_PATTERN, CUSTOM_REVISION_PATTERN } from './custom-library'
import type { MediaSource } from './library'

export const ASSET_SCHEME = 'asset'

function assertCustomSource(source: Extract<MediaSource, { kind: 'custom' }>): void {
  if (
    !CUSTOM_CHARACTER_ID_PATTERN.test(source.characterId) ||
    !CUSTOM_REVISION_PATTERN.test(source.revision)
  ) {
    throw new Error('素材暂时无法打开，请重试。')
  }
}

export function toClipUrl(source: MediaSource): string {
  if (source.kind === 'pack') {
    return `${ASSET_SCHEME}://local/clip/${encodeURIComponent(source.relativePath)}`
  }
  assertCustomSource(source)
  return `${ASSET_SCHEME}://local/custom-clip/${encodeURIComponent(source.characterId)}/${encodeURIComponent(source.revision)}`
}

export function toElementUrl(element: string): string {
  return `${ASSET_SCHEME}://local/element/${encodeURIComponent(`${element}.mp4`)}`
}

export function toVoiceUrl(source: MediaSource): string {
  if (source.kind === 'pack') {
    return `${ASSET_SCHEME}://local/voice/${encodeURIComponent(source.relativePath)}`
  }
  assertCustomSource(source)
  return `${ASSET_SCHEME}://local/custom-voice/${encodeURIComponent(source.characterId)}/${encodeURIComponent(source.revision)}`
}

export function toBgmUrl(fileName: string): string {
  return `${ASSET_SCHEME}://local/bgm/${encodeURIComponent(fileName)}`
}

export function toCardUrl(projectId: string, fileName: string): string {
  return `${ASSET_SCHEME}://local/card/${encodeURIComponent(projectId)}/${encodeURIComponent(fileName)}`
}

type MediaKind = 'clip' | 'voice'

export function toMediaAssetKey(source: MediaSource, kind: MediaKind): string {
  if (source.kind === 'custom') assertCustomSource(source)
  return kind === 'clip' ? clipAssetId(source) : voiceAssetId(source)
}
