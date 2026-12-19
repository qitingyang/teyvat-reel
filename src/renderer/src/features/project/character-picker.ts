import { describeCustomCharacter, type CustomLibrarySnapshot } from '@shared/domain/custom-library'
import {
  ELEMENTS,
  OTHER_CHARACTER_ELEMENT,
  type CharacterElement,
  type ClipRef,
  type Element,
} from '@shared/domain/library'

interface PickerColumn {
  element: CharacterElement
  label: string
  clips: ClipRef[]
}

export function matchesClip(clip: ClipRef, keyword: string): boolean {
  if (clip.character.includes(keyword)) return true
  return `${clip.nativeElement}${clip.character}`.includes(keyword)
}

export function filterClips(clips: readonly ClipRef[], keyword: string): ClipRef[] {
  const query = keyword.trim()
  if (query === '') return [...clips]
  return clips.filter((clip) => matchesClip(clip, query))
}

export function buildPickerElements(
  clips: readonly ClipRef[],
  element: Element,
  keyword: string,
): PickerColumn[] {
  const visible = filterClips(clips, keyword)
  const columns: PickerColumn[] = []
  const order: CharacterElement[] = [
    element,
    ...ELEMENTS.filter((item) => item !== element),
    ...(visible.some((clip) => clip.nativeElement === OTHER_CHARACTER_ELEMENT)
      ? [OTHER_CHARACTER_ELEMENT]
      : []),
  ]
  for (const nativeElement of order) {
    const columnClips = visible.filter((clip) => clip.nativeElement === nativeElement)
    if (columnClips.length === 0) continue
    columns.push({
      element: nativeElement,
      label:
        nativeElement === OTHER_CHARACTER_ELEMENT
          ? '其他角色'
          : nativeElement === element
            ? `${nativeElement}元素`
            : `其他：${nativeElement}`,
      clips: columnClips,
    })
  }
  return columns
}

export function pickerLabel(clip: ClipRef | null, element: Element): string {
  if (clip === null) return ''
  if (clip.nativeElement === element) return clip.character
  return `${clip.character}（${clip.nativeElement}）`
}

export interface MissingCharacterDisplay {
  name: string | null
  status: 'retired' | 'unavailable'
}

export function missingCharacterDisplay(
  key: string,
  customLibrary: CustomLibrarySnapshot | null,
): MissingCharacterDisplay | null {
  const description = describeCustomCharacter(key, customLibrary)
  if (description === null) return null
  if (description.state === 'retired') {
    return { name: description.name, status: 'retired' }
  }
  if (description.state === 'unavailable') {
    return { name: description.name, status: 'unavailable' }
  }
  return null
}

export function formatCharacterLabel(
  key: string,
  clips: readonly ClipRef[],
  customLibrary: CustomLibrarySnapshot | null,
): string {
  const clip = clips.find((item) => item.key === key)
  if (clip !== undefined) return clip.character

  const missing = missingCharacterDisplay(key, customLibrary)
  if (missing === null) return key
  if (missing.status === 'retired') {
    return `自定义角色「${missing.name ?? '未知角色'}」已删除`
  }
  if (missing.name !== null) return `自定义角色「${missing.name}」素材不可用`
  return '自定义角色（暂时无法使用）'
}
