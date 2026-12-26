import { z } from 'zod'
import { CHARACTER_ELEMENTS } from './characters'
import { CHARACTER_ELEMENT_OPTIONS, OTHER_CHARACTER_ELEMENT, type ScanError } from './library'

const CUSTOM_LIBRARY_SCHEMA_VERSION = 1
export const MAX_CUSTOM_CHARACTER_NAME = 32
export const CUSTOM_CHARACTER_ID_PATTERN = /^[0-9a-f]{12}$/
export const CUSTOM_REVISION_PATTERN = /^[0-9a-f]{12}$/
export const DEFAULT_CUSTOM_CHARACTER_ELEMENT = OTHER_CHARACTER_ELEMENT
const CUSTOM_CHARACTER_KEY_PREFIX = 'custom:'
const BUILTIN_NAME_KEYS = new Set(
  Object.keys(CHARACTER_ELEMENTS).map((name) => customCharacterNameKey(name)),
)

export function normalizeCustomCharacterName(value: string): string {
  return value.trim().normalize('NFC')
}

function hasForbiddenCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (
      character === '\\' ||
      character === '/' ||
      (codePoint >= 0x00 && codePoint <= 0x1f) ||
      (codePoint >= 0x7f && codePoint <= 0x9f)
    ) {
      return true
    }
  }
  return false
}

export function validateCustomCharacterName(value: string): string | null {
  const normalized = normalizeCustomCharacterName(value)
  const length = Array.from(normalized).length
  if (length === 0) return '角色名不能为空'
  if (length > MAX_CUSTOM_CHARACTER_NAME) {
    return `角色名最多 ${MAX_CUSTOM_CHARACTER_NAME} 个字符`
  }
  if (hasForbiddenCharacter(normalized)) {
    return '角色名不能包含斜杠或不可见字符'
  }
  return null
}

export function customCharacterNameKey(value: string): string {
  return normalizeCustomCharacterName(value).toLowerCase()
}

export function isBuiltinCharacterName(value: string): boolean {
  return BUILTIN_NAME_KEYS.has(customCharacterNameKey(value))
}

export function customCharacterKey(id: string): string {
  return `${CUSTOM_CHARACTER_KEY_PREFIX}${id}`
}

export function customCharacterIdFromKey(key: string): string | null {
  if (!key.startsWith(CUSTOM_CHARACTER_KEY_PREFIX)) return null
  const id = key.slice(CUSTOM_CHARACTER_KEY_PREFIX.length)
  return CUSTOM_CHARACTER_ID_PATTERN.test(id) ? id : null
}

export function isCustomCharacterKey(key: string): boolean {
  return customCharacterIdFromKey(key) !== null
}

const customCharacterNameSchema = z
  .string()
  .transform(normalizeCustomCharacterName)
  .superRefine((value, context) => {
    const message = validateCustomCharacterName(value)
    if (message !== null) context.addIssue({ code: 'custom', message })
  })

const customCharacterIdSchema = z
  .string()
  .regex(CUSTOM_CHARACTER_ID_PATTERN, 'id 必须是 12 位小写十六进制')

const customRevisionSchema = z
  .string()
  .regex(CUSTOM_REVISION_PATTERN, 'revision 必须是 12 位小写十六进制')

export const customCharacterRecordSchema = z
  .object({
    id: customCharacterIdSchema,
    name: customCharacterNameSchema,
    element: z.enum(CHARACTER_ELEMENT_OPTIONS),
    clipRevision: customRevisionSchema,
    voiceRevision: customRevisionSchema,
  })
  .strict()

export const retiredCharacterSchema = z
  .object({
    id: customCharacterIdSchema,
    name: customCharacterNameSchema,
  })
  .strict()

export const customLibraryManifestSchema = z
  .object({
    schemaVersion: z.literal(CUSTOM_LIBRARY_SCHEMA_VERSION),
    characters: z.array(customCharacterRecordSchema),
    retiredCharacters: z.array(retiredCharacterSchema),
  })
  .strict()
  .superRefine((manifest, context) => {
    const seenIds = new Map<string, string>()
    manifest.characters.forEach((character, index) => {
      const previous = seenIds.get(character.id)
      if (previous !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['characters', index, 'id'],
          message: `角色 id 与 ${previous} 重复`,
        })
      } else {
        seenIds.set(character.id, `characters.${index}`)
      }
    })
    manifest.retiredCharacters.forEach((character, index) => {
      const previous = seenIds.get(character.id)
      if (previous !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['retiredCharacters', index, 'id'],
          message: `角色 id 与 ${previous} 重复`,
        })
      } else {
        seenIds.set(character.id, `retiredCharacters.${index}`)
      }
    })

    const seenNames = new Map<string, number>()
    manifest.characters.forEach((character, index) => {
      const nameKey = customCharacterNameKey(character.name)
      if (BUILTIN_NAME_KEYS.has(nameKey)) {
        context.addIssue({
          code: 'custom',
          path: ['characters', index, 'name'],
          message: '角色名与内置角色重复',
        })
        return
      }
      const previous = seenNames.get(nameKey)
      if (previous !== undefined) {
        context.addIssue({
          code: 'custom',
          path: ['characters', index, 'name'],
          message: `角色名与 characters.${previous}.name 重复`,
        })
      } else {
        seenNames.set(nameKey, index)
      }
    })

    const seenRevisions = new Map<string, string>()
    manifest.characters.forEach((character, index) => {
      for (const [field, revision] of [
        ['clipRevision', character.clipRevision],
        ['voiceRevision', character.voiceRevision],
      ] as const) {
        const previous = seenRevisions.get(revision)
        if (previous !== undefined) {
          context.addIssue({
            code: 'custom',
            path: ['characters', index, field],
            message: `媒体 revision 与 ${previous} 重复`,
          })
        } else {
          seenRevisions.set(revision, `characters.${index}.${field}`)
        }
      }
    })
  })

export type CustomCharacterRecord = z.infer<typeof customCharacterRecordSchema>
export type RetiredCharacter = z.infer<typeof retiredCharacterSchema>
export type CustomLibraryManifest = z.infer<typeof customLibraryManifestSchema>

export interface CustomCharacterView extends CustomCharacterRecord {
  key: string
  clipDuration: number | null
  voiceDuration: number | null
  clipError: string | null
  voiceError: string | null
  available: boolean
  referenceCount: number
}

export type CustomLibraryStatus = 'ready' | 'corrupt' | 'error'

export interface CustomLibrarySnapshot {
  status: CustomLibraryStatus
  writable: boolean
  characters: CustomCharacterView[]
  retiredCharacters: RetiredCharacter[]
  errors: ScanError[]
}

export function emptyCustomLibrarySnapshot(): CustomLibrarySnapshot {
  return {
    status: 'ready',
    writable: true,
    characters: [],
    retiredCharacters: [],
    errors: [],
  }
}

export function emptyCustomLibraryManifest(): CustomLibraryManifest {
  return {
    schemaVersion: CUSTOM_LIBRARY_SCHEMA_VERSION,
    characters: [],
    retiredCharacters: [],
  }
}

export interface CustomCharacterDescription {
  name: string | null
  state: 'active' | 'unavailable' | 'retired'
}

export function describeCustomCharacter(
  key: string,
  library: CustomLibrarySnapshot | null,
): CustomCharacterDescription | null {
  if (!key.startsWith(CUSTOM_CHARACTER_KEY_PREFIX)) return null
  const active = library?.characters.find((character) => character.key === key)
  if (active !== undefined) {
    return {
      name: active.name,
      state: active.available ? 'active' : 'unavailable',
    }
  }
  const id = customCharacterIdFromKey(key)
  if (id === null) return { name: null, state: 'unavailable' }
  const retired = library?.retiredCharacters.find((character) => character.id === id)
  if (retired !== undefined) return { name: retired.name, state: 'retired' }
  return { name: null, state: 'unavailable' }
}
