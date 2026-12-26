import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { elementOfCharacter } from '../../shared/domain/characters'
import { toElementUrl } from '../../shared/domain/asset-url'
import {
  emptyCustomLibrarySnapshot,
  type CustomLibrarySnapshot,
} from '../../shared/domain/custom-library'
import {
  CHARACTER_ELEMENT_OPTIONS,
  ELEMENTS,
  OTHER_CHARACTER_ELEMENT,
  isBgmFileName,
  isElement,
  type BgmCatalog,
  type BgmRef,
  type ClipCatalog,
  type ClipRef,
  type CharacterElement,
  type Element,
  type ElementAsset,
  type ElementGroup,
  type LibrarySnapshot,
  type MediaSource,
  type ScanError,
  type VoiceCatalog,
  type VoiceGroup,
  type VoiceRef,
} from '../../shared/domain/library'
import { packageBgmRoot, packageClipsRoot, packageElementsRoot, packageVoicesRoot } from './layout'
import { readMediaDuration } from './media-duration'

const LOCALE = 'zh-Hans-CN'
type DurationReader = (filePath: string) => Promise<number>
type PackMediaSource = Extract<MediaSource, { kind: 'pack' }>
type DiscoveredClip = Omit<ClipRef, 'duration' | 'nativeElement' | 'source'> & {
  nativeElement: Element
  source: PackMediaSource
}
type DiscoveredVoice = Omit<VoiceRef, 'duration'> & { source: PackMediaSource }

function byCodeUnit(left: string, right: string): number {
  if (left === right) return 0
  return left < right ? -1 : 1
}

function byCharacterKey(
  left: { character: string; key: string },
  right: { character: string; key: string },
): number {
  const byName = left.character.localeCompare(right.character, LOCALE)
  return byName !== 0 ? byName : byCodeUnit(left.key, right.key)
}

function emptyClipGroups(): ElementGroup[] {
  return ELEMENTS.map((element) => ({ element, clips: [] }))
}

function emptyVoiceGroups(): VoiceGroup[] {
  return ELEMENTS.map((element) => ({ element, voices: [] }))
}

function emptyElements(): ElementAsset[] {
  return ELEMENTS.map((element) => ({ element, url: null, duration: null }))
}

async function readFiles(
  root: string,
  missingMessage: string,
): Promise<{ fileNames: string[] } | { error: ScanError }> {
  try {
    if (!(await stat(root)).isDirectory()) {
      return { error: { path: root, message: '这里不是文件夹，请重新选择素材包。' } }
    }
  } catch {
    return { error: { path: root, message: missingMessage } }
  }

  try {
    const entries = await readdir(root, { withFileTypes: true })
    return { fileNames: entries.filter((entry) => entry.isFile()).map((entry) => entry.name) }
  } catch {
    return { error: { path: root, message: '无法打开文件夹，请检查访问权限后重试。' } }
  }
}

async function readPositiveDuration(
  filePath: string,
  readDuration: DurationReader,
): Promise<number> {
  const duration = await readDuration(filePath)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法识别文件')
  return duration
}

async function scanClips(root: string, readDuration: DurationReader): Promise<ClipCatalog> {
  const directory = await readFiles(root, '找不到「角色片段」文件夹，请检查素材包。')
  if ('error' in directory) {
    return { groups: emptyClipGroups(), clips: [], total: 0, errors: [directory.error] }
  }

  const mp4Names = directory.fileNames
    .filter((fileName) => fileName.toLowerCase().endsWith('.mp4'))
    .sort(byCodeUnit)
  if (mp4Names.length === 0) {
    return {
      groups: emptyClipGroups(),
      clips: [],
      total: 0,
      errors: [{ path: root, message: '没有找到 MP4 角色片段。' }],
    }
  }

  const seen = new Set<string>()
  const errors: ScanError[] = []
  const discovered: DiscoveredClip[] = []

  for (const fileName of mp4Names) {
    const character = fileName.slice(0, -'.mp4'.length)
    const nativeElement = elementOfCharacter(character)
    if (nativeElement === null) {
      errors.push({ path: fileName, message: `无法识别角色：${character}` })
      continue
    }
    if (seen.has(character)) {
      errors.push({ path: fileName, message: `角色名重复：${character}，只使用其中一份。` })
      continue
    }
    seen.add(character)
    discovered.push({
      key: character,
      character,
      source: { kind: 'pack', relativePath: fileName },
      nativeElement,
    })
  }

  discovered.sort(byCharacterKey)
  const clipResults = await Promise.all(
    discovered.map(async (clip) => {
      try {
        return {
          clip: {
            ...clip,
            duration: await readPositiveDuration(
              join(root, clip.source.relativePath),
              readDuration,
            ),
          },
          error: null,
        }
      } catch {
        return {
          clip: { ...clip, duration: null },
          error: { path: clip.source.relativePath, message: '无法识别片段，请更换文件后重试。' },
        }
      }
    }),
  )
  const clips: ClipRef[] = []
  for (const result of clipResults) {
    clips.push(result.clip)
    if (result.error !== null) errors.push(result.error)
  }

  const buckets = new Map<Element, ClipRef[]>(ELEMENTS.map((element) => [element, []]))
  for (const clip of clips) {
    if (isElement(clip.nativeElement)) buckets.get(clip.nativeElement)?.push(clip)
  }
  return {
    groups: ELEMENTS.map((element) => ({ element, clips: buckets.get(element) ?? [] })),
    clips,
    total: clips.length,
    errors,
  }
}

async function scanVoices(root: string, readDuration: DurationReader): Promise<VoiceCatalog> {
  const directory = await readFiles(root, '找不到「角色语音」文件夹，请检查素材包。')
  if ('error' in directory) {
    return { groups: emptyVoiceGroups(), total: 0, errors: [directory.error] }
  }
  if (!directory.fileNames.some((fileName) => fileName.toLowerCase().endsWith('.mp3'))) {
    return {
      groups: emptyVoiceGroups(),
      total: 0,
      errors: [{ path: root, message: '没有找到 MP3 角色语音。' }],
    }
  }

  const seen = new Set<string>()
  const errors: ScanError[] = []
  const collected: DiscoveredVoice[] = []
  for (const fileName of [...directory.fileNames].sort(byCodeUnit)) {
    if (!fileName.toLowerCase().endsWith('.mp3')) continue
    const character = fileName.slice(0, -'.mp3'.length)
    if (character === '') {
      errors.push({ path: fileName, message: '文件名缺少角色名。' })
      continue
    }
    if (elementOfCharacter(character) === null) {
      errors.push({ path: fileName, message: `无法识别角色：${character}` })
      continue
    }
    if (seen.has(character)) {
      errors.push({ path: fileName, message: `角色名重复：${character}，只使用其中一份。` })
      continue
    }
    seen.add(character)
    collected.push({
      key: character,
      character,
      source: { kind: 'pack', relativePath: fileName },
    })
  }
  collected.sort(byCharacterKey)

  const voiceResults = await Promise.all(
    collected.map(async (voice) => {
      try {
        const duration = await readPositiveDuration(
          join(root, voice.source.relativePath),
          readDuration,
        )
        return { voice: { ...voice, duration }, error: null }
      } catch {
        return {
          voice: null,
          error: { path: voice.source.relativePath, message: '无法识别语音，请更换文件后重试。' },
        }
      }
    }),
  )
  const voices: VoiceRef[] = []
  for (const result of voiceResults) {
    if (result.error !== null) errors.push(result.error)
    if (result.voice !== null) voices.push(result.voice)
  }

  const buckets = new Map<Element, VoiceRef[]>(ELEMENTS.map((element) => [element, []]))
  for (const voice of voices) {
    const element = elementOfCharacter(voice.character)
    if (element !== null) buckets.get(element)?.push(voice)
  }
  const groups: VoiceGroup[] = []
  for (const element of ELEMENTS) {
    const elementVoices = buckets.get(element) ?? []
    if (elementVoices.length === 0) {
      errors.push({ path: element, message: `没有找到${element}元素的语音` })
    }
    groups.push({ element, voices: elementVoices })
  }
  return { groups, total: voices.length, errors }
}

async function scanBgm(root: string): Promise<BgmCatalog> {
  const directory = await readFiles(root, '找不到「BGM」文件夹，请检查素材包。')
  if ('error' in directory) return { files: [], errors: [directory.error] }

  const files: BgmRef[] = directory.fileNames
    .filter(isBgmFileName)
    .map((fileName) => ({ fileName }))
    .sort((left, right) => left.fileName.localeCompare(right.fileName, LOCALE))
  return {
    files,
    errors: files.length === 0 ? [{ path: root, message: '没有找到 MP3 背景音乐。' }] : [],
  }
}

async function scanElements(root: string, readDuration: DurationReader): Promise<ElementAsset[]> {
  return Promise.all(
    ELEMENTS.map(async (element): Promise<ElementAsset> => {
      const filePath = join(root, `${element}.mp4`)
      try {
        if (!(await stat(filePath)).isFile()) return { element, url: null, duration: null }
        return {
          element,
          url: toElementUrl(element),
          duration: await readPositiveDuration(filePath, readDuration),
        }
      } catch {
        return { element, url: null, duration: null }
      }
    }),
  )
}

function unconfiguredLibrary(): LibrarySnapshot {
  return {
    configured: false,
    clips: { groups: emptyClipGroups(), clips: [], total: 0, errors: [] },
    voices: { groups: emptyVoiceGroups(), total: 0, errors: [] },
    bgm: { files: [], errors: [] },
    elements: emptyElements(),
    custom: emptyCustomLibrarySnapshot(),
  }
}

export async function scanLibrary(
  root: string | null,
  readDuration: DurationReader = readMediaDuration,
): Promise<LibrarySnapshot> {
  if (root === null) return unconfiguredLibrary()

  const [clips, voices, bgm, elements] = await Promise.all([
    scanClips(packageClipsRoot(root), readDuration),
    scanVoices(packageVoicesRoot(root), readDuration),
    scanBgm(packageBgmRoot(root)),
    scanElements(packageElementsRoot(root), readDuration),
  ])
  return {
    configured: true,
    clips,
    voices,
    bgm,
    elements,
    custom: emptyCustomLibrarySnapshot(),
  }
}

export async function scanUnifiedLibrary(
  root: string | null,
  custom: CustomLibrarySnapshot,
  readDuration: DurationReader = readMediaDuration,
): Promise<LibrarySnapshot> {
  const base = await scanLibrary(root, readDuration)
  const customClips: ClipRef[] = []
  const customVoiceEntries: Array<{ element: CharacterElement; voice: VoiceRef }> = []

  for (const character of custom.characters) {
    if (
      !character.available ||
      character.clipDuration === null ||
      character.voiceDuration === null
    ) {
      continue
    }
    customClips.push({
      key: character.key,
      character: character.name,
      source: {
        kind: 'custom',
        characterId: character.id,
        revision: character.clipRevision,
      },
      nativeElement: character.element,
      duration: character.clipDuration,
    })
    customVoiceEntries.push({
      element: character.element,
      voice: {
        key: character.key,
        character: character.name,
        source: {
          kind: 'custom',
          characterId: character.id,
          revision: character.voiceRevision,
        },
        duration: character.voiceDuration,
      },
    })
  }

  const clips = [...base.clips.clips, ...customClips].sort(byCharacterKey)
  const clipBuckets = new Map<CharacterElement, ClipRef[]>(
    CHARACTER_ELEMENT_OPTIONS.map((element) => [element, []]),
  )
  for (const clip of clips) clipBuckets.get(clip.nativeElement)?.push(clip)

  const baseVoices = base.voices.groups.flatMap((group) => group.voices)
  const voices = [...baseVoices, ...customVoiceEntries.map((entry) => entry.voice)].sort(
    byCharacterKey,
  )
  const voiceBuckets = new Map<CharacterElement, VoiceRef[]>(
    CHARACTER_ELEMENT_OPTIONS.map((element) => [element, []]),
  )
  for (const group of base.voices.groups) {
    voiceBuckets.get(group.element)?.push(...group.voices)
  }
  for (const entry of customVoiceEntries) {
    voiceBuckets.get(entry.element)?.push(entry.voice)
  }

  const coveredVoiceElements = new Set(customVoiceEntries.map((entry) => entry.element))
  const voiceErrors = base.voices.errors.filter((error) => {
    if (!isElement(error.path) || !coveredVoiceElements.has(error.path)) return true
    return error.message !== `没有找到${error.path}元素的语音`
  })

  const clipGroups: ElementGroup[] = ELEMENTS.map((element) => ({
    element,
    clips: clipBuckets.get(element) ?? [],
  }))
  const otherClips = clipBuckets.get(OTHER_CHARACTER_ELEMENT) ?? []
  if (otherClips.length > 0) {
    clipGroups.push({ element: OTHER_CHARACTER_ELEMENT, clips: otherClips })
  }
  const voiceGroups: VoiceGroup[] = ELEMENTS.map((element) => ({
    element,
    voices: [...(voiceBuckets.get(element) ?? [])].sort(byCharacterKey),
  }))
  const otherVoices = voiceBuckets.get(OTHER_CHARACTER_ELEMENT) ?? []
  if (otherVoices.length > 0) {
    voiceGroups.push({
      element: OTHER_CHARACTER_ELEMENT,
      voices: [...otherVoices].sort(byCharacterKey),
    })
  }

  return {
    ...base,
    clips: {
      groups: clipGroups,
      clips,
      total: clips.length,
      errors: base.clips.errors,
    },
    voices: {
      groups: voiceGroups,
      total: voices.length,
      errors: voiceErrors,
    },
    custom,
  }
}
