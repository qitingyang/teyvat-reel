import type { Element, MediaSource } from './library'

/** 平台无关素材 ID；同一素材在两端必须得到相同结果。 */
export function clipAssetId(source: MediaSource): string {
  return source.kind === 'pack'
    ? `clip:pack:${source.relativePath}`
    : `clip:custom:${source.characterId}:${source.revision}`
}

export function voiceAssetId(source: MediaSource): string {
  return source.kind === 'pack'
    ? `voice:pack:${source.relativePath}`
    : `voice:custom:${source.characterId}:${source.revision}`
}

export function bgmAssetId(fileName: string): string {
  return `bgm:${fileName}`
}

export function elementAssetId(element: Element): string {
  return `element:${element}`
}
