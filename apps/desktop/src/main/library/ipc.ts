import { dialog, ipcMain } from 'electron'
import { z } from 'zod'
import { API_CHANNELS, type LibraryFolderResult } from '../../shared/api'
import {
  CUSTOM_CHARACTER_ID_PATTERN,
  normalizeCustomCharacterName,
  validateCustomCharacterName,
} from '../../shared/domain/custom-library'
import {
  CHARACTER_ELEMENT_OPTIONS,
  type CharacterElement,
  type LibrarySnapshot,
} from '../../shared/domain/library'
import type { Settings, SettingsSnapshot } from '../../shared/domain/settings'
import type { CustomLibrary } from './custom-library'

interface LibraryIpcDeps {
  getSettings: () => Settings
  applySettings: (settings: unknown) => Promise<SettingsSnapshot>
  scan: () => Promise<LibrarySnapshot>
}

interface CustomLibraryIpcDeps {
  customLibrary: CustomLibrary
  scan: () => Promise<LibrarySnapshot>
}

const customIdSchema = z
  .string()
  .regex(CUSTOM_CHARACTER_ID_PATTERN, '找不到这个自定义角色，请关闭后重新打开。')
const customNameSchema = z
  .string()
  .transform(normalizeCustomCharacterName)
  .superRefine((value, context) => {
    const message = validateCustomCharacterName(value)
    if (message !== null) context.addIssue({ code: 'custom', message })
  })
const customElementSchema = z.enum(CHARACTER_ELEMENT_OPTIONS)

function parseCustomId(raw: unknown): string {
  const parsed = customIdSchema.safeParse(raw)
  if (!parsed.success) throw new Error('找不到这个自定义角色，请关闭后重新打开。')
  return parsed.data
}

function parseCustomName(raw: unknown): string {
  const parsed = customNameSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  const issue = parsed.error.issues.find((item) => item.code === 'custom')
  throw new Error(issue?.message ?? '请输入角色名。')
}

function parseCustomElement(raw: unknown): CharacterElement {
  const parsed = customElementSchema.safeParse(raw)
  if (!parsed.success) throw new Error('请重新选择所属元素。')
  return parsed.data
}

async function chooseMediaFile(kind: 'clip' | 'voice', title: string): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    title,
    properties: ['openFile'],
    filters: [
      {
        name: kind === 'clip' ? 'H.264 MP4 视频' : 'MP3 音频',
        extensions: [kind === 'clip' ? 'mp4' : 'mp3'],
      },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0] ?? null
}

export function registerLibraryIpc(deps: LibraryIpcDeps): void {
  ipcMain.handle(API_CHANNELS.library.scan, (): Promise<LibrarySnapshot> => deps.scan())

  ipcMain.handle(
    API_CHANNELS.library.selectFolder,
    async (): Promise<LibraryFolderResult | null> => {
      const result = await dialog.showOpenDialog({
        title: '选择素材包文件夹',
        properties: ['openDirectory'],
      })
      if (result.canceled || result.filePaths.length === 0) return null
      const materialRoot = result.filePaths[0]
      if (materialRoot === undefined) return null

      const settings = await deps.applySettings({ ...deps.getSettings(), materialRoot })
      const library = await deps.scan()
      return { settings, library }
    },
  )
}

export function registerCustomLibraryIpc(deps: CustomLibraryIpcDeps): void {
  ipcMain.handle(
    API_CHANNELS.customLibrary.create,
    async (_event, rawName: unknown, rawElement: unknown): Promise<LibrarySnapshot | null> => {
      const name = parseCustomName(rawName)
      const element = parseCustomElement(rawElement)
      await deps.customLibrary.validateNewCharacter(name, element)

      const clipSourcePath = await chooseMediaFile('clip', '选择自定义角色片段')
      if (clipSourcePath === null) return null
      const voiceSourcePath = await chooseMediaFile('voice', '选择自定义角色语音')
      if (voiceSourcePath === null) return null

      await deps.customLibrary.create({
        name,
        element,
        clipSourcePath,
        voiceSourcePath,
      })
      return deps.scan()
    },
  )

  ipcMain.handle(
    API_CHANNELS.customLibrary.update,
    async (
      _event,
      rawId: unknown,
      rawName: unknown,
      rawElement: unknown,
    ): Promise<LibrarySnapshot> => {
      const id = parseCustomId(rawId)
      const name = parseCustomName(rawName)
      const element = parseCustomElement(rawElement)
      await deps.customLibrary.update(id, name, element)
      return deps.scan()
    },
  )

  async function replaceMedia(
    rawId: unknown,
    kind: 'clip' | 'voice',
  ): Promise<LibrarySnapshot | null> {
    const id = parseCustomId(rawId)
    await deps.customLibrary.validateCharacterMutation(id)
    const title = kind === 'clip' ? '选择新的角色片段' : '选择新的角色语音'
    const sourcePath = await chooseMediaFile(kind, title)
    if (sourcePath === null) return null
    if (kind === 'clip') await deps.customLibrary.replaceClip(id, sourcePath)
    else await deps.customLibrary.replaceVoice(id, sourcePath)
    return deps.scan()
  }

  ipcMain.handle(
    API_CHANNELS.customLibrary.replaceClip,
    (_event, rawId: unknown): Promise<LibrarySnapshot | null> => replaceMedia(rawId, 'clip'),
  )

  ipcMain.handle(
    API_CHANNELS.customLibrary.replaceVoice,
    (_event, rawId: unknown): Promise<LibrarySnapshot | null> => replaceMedia(rawId, 'voice'),
  )

  ipcMain.handle(
    API_CHANNELS.customLibrary.delete,
    async (_event, rawId: unknown): Promise<LibrarySnapshot> => {
      const id = parseCustomId(rawId)
      await deps.customLibrary.remove(id)
      return deps.scan()
    },
  )
}
