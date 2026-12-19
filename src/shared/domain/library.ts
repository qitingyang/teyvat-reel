import { isBareFileName } from './file-name'
import type { CustomLibrarySnapshot } from './custom-library'

export const ELEMENTS = ['风', '火', '岩', '雷', '草', '水', '冰'] as const
export type Element = (typeof ELEMENTS)[number]
export const OTHER_CHARACTER_ELEMENT = '其他' as const
export const CHARACTER_ELEMENT_OPTIONS = [...ELEMENTS, OTHER_CHARACTER_ELEMENT] as const
export type CharacterElement = (typeof CHARACTER_ELEMENT_OPTIONS)[number]

export type MediaSource =
  | {
      kind: 'pack'
      relativePath: string
    }
  | {
      kind: 'custom'
      characterId: string
      revision: string
    }

export interface ClipRef {
  key: string
  character: string
  source: MediaSource
  nativeElement: CharacterElement
  duration: number | null
}

export interface ElementAsset {
  element: Element
  url: string | null
  duration: number | null
}

export interface ElementGroup {
  element: CharacterElement
  clips: ClipRef[]
}

export interface VoiceRef {
  key: string
  character: string
  source: MediaSource
  duration: number
}

export interface VoiceGroup {
  element: CharacterElement
  voices: VoiceRef[]
}

export interface BgmRef {
  fileName: string
}

export interface ScanError {
  path: string
  message: string
}

export interface ClipCatalog {
  groups: ElementGroup[]
  clips: ClipRef[]
  total: number
  errors: ScanError[]
}

export interface VoiceCatalog {
  groups: VoiceGroup[]
  total: number
  errors: ScanError[]
}

export interface BgmCatalog {
  files: BgmRef[]
  errors: ScanError[]
}

export interface LibrarySnapshot {
  configured: boolean
  clips: ClipCatalog
  voices: VoiceCatalog
  bgm: BgmCatalog
  elements: ElementAsset[]
  custom: CustomLibrarySnapshot
}

export function isElement(value: string): value is Element {
  return (ELEMENTS as readonly string[]).includes(value)
}

export function isCharacterElement(value: string): value is CharacterElement {
  return (CHARACTER_ELEMENT_OPTIONS as readonly string[]).includes(value)
}

export function isBgmFileName(fileName: string): boolean {
  if (!isBareFileName(fileName)) return false
  if (fileName.length <= '.mp3'.length) return false
  return fileName.toLowerCase().endsWith('.mp3')
}

export function buildVoiceIndex(voices: VoiceCatalog | null): Map<string, VoiceRef> {
  const index = new Map<string, VoiceRef>()
  if (voices === null) return index
  for (const group of voices.groups) {
    for (const voice of group.voices) {
      index.set(voice.key, voice)
    }
  }
  return index
}
