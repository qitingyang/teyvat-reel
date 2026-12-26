import { dialog, ipcMain } from 'electron'
import { z } from 'zod'
import { API_CHANNELS } from '../../shared/api'
import { defaultLayout } from '../../shared/domain/layout'
import type { ExportSettings } from '../../shared/domain/export-rules'
import {
  CARD_IMAGE_EXTENSIONS,
  type Project,
  type ProjectSummary,
} from '../../shared/domain/project'
import type { ProjectStore } from './store'
import { exportSettingsSchema } from '@teyvat-reel/project-format'

interface ProjectsIpcDeps {
  getStore: () => ProjectStore
}

const idSchema = z.string()
const renameArgsSchema = z.tuple([z.string(), z.string()])
const writeArgsSchema = z.tuple([z.string(), z.record(z.string(), z.unknown())])
const saveCroppedCardArgsSchema = z.tuple([
  z.string(),
  z.enum(CARD_IMAGE_EXTENSIONS),
  z.instanceof(Uint8Array),
])
const removeUnusedCardArgsSchema = z.tuple([z.string(), z.string()])

function invalidProjectArgs(): Error {
  return new Error('项目信息不完整，请返回项目列表后重试。')
}

export function registerProjectsIpc(deps: ProjectsIpcDeps): void {
  ipcMain.handle(API_CHANNELS.projects.list, (): Promise<ProjectSummary[]> =>
    deps.getStore().list(),
  )

  ipcMain.handle(
    API_CHANNELS.projects.create,
    async (_event, rawName: unknown, rawCount: unknown): Promise<ProjectSummary> => {
      const name = z.string().safeParse(rawName)
      if (!name.success) throw new Error('请输入项目名称。')
      const count = z.number().safeParse(rawCount)
      if (!count.success) throw new Error('请选择人数。')
      const layout = defaultLayout(count.data)
      if (layout === null) throw new Error('请选择人数。')
      return deps.getStore().create(name.data, layout)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.rename,
    async (_event, rawId: unknown, rawName: unknown): Promise<ProjectSummary> => {
      const parsed = renameArgsSchema.safeParse([rawId, rawName])
      if (!parsed.success) throw invalidProjectArgs()
      const [id, name] = parsed.data
      return deps.getStore().rename(id, name)
    },
  )

  ipcMain.handle(API_CHANNELS.projects.delete, async (_event, rawId: unknown): Promise<void> => {
    const parsed = idSchema.safeParse(rawId)
    if (!parsed.success) throw invalidProjectArgs()
    await deps.getStore().remove(parsed.data)
  })

  ipcMain.handle(API_CHANNELS.projects.read, async (_event, rawId: unknown): Promise<Project> => {
    const parsed = idSchema.safeParse(rawId)
    if (!parsed.success) throw invalidProjectArgs()
    return deps.getStore().read(parsed.data)
  })

  ipcMain.handle(
    API_CHANNELS.projects.write,
    async (_event, rawId: unknown, rawProject: unknown): Promise<Project> => {
      const parsed = writeArgsSchema.safeParse([rawId, rawProject])
      if (!parsed.success) throw invalidProjectArgs()
      const [id, project] = parsed.data
      return deps.getStore().write(id, project as Project)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.selectCard,
    async (_event, rawId: unknown): Promise<string | null> => {
      const parsed = idSchema.safeParse(rawId)
      if (!parsed.success) throw invalidProjectArgs()
      const result = await dialog.showOpenDialog({
        title: '选择名片图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      })
      if (result.canceled || result.filePaths.length === 0) return null
      const sourcePath = result.filePaths[0]
      if (sourcePath === undefined) return null
      return deps.getStore().copyCard(parsed.data, sourcePath)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.saveCroppedCard,
    async (_event, rawId: unknown, rawExtension: unknown, rawData: unknown): Promise<string> => {
      const parsed = saveCroppedCardArgsSchema.safeParse([rawId, rawExtension, rawData])
      if (!parsed.success) throw invalidProjectArgs()
      const [id, extension, data] = parsed.data
      return deps.getStore().saveCroppedCard(id, extension, data)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.removeUnusedCard,
    async (_event, rawId: unknown, rawFileName: unknown): Promise<void> => {
      const parsed = removeUnusedCardArgsSchema.safeParse([rawId, rawFileName])
      if (!parsed.success) throw invalidProjectArgs()
      const [id, fileName] = parsed.data
      await deps.getStore().removeUnusedCard(id, fileName)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.getExportSettings,
    async (_event, rawId: unknown): Promise<ExportSettings> => {
      const parsed = idSchema.safeParse(rawId)
      if (!parsed.success) throw invalidProjectArgs()
      return deps.getStore().getExportSettings(parsed.data)
    },
  )

  ipcMain.handle(
    API_CHANNELS.projects.saveExportSettings,
    async (_event, rawId: unknown, rawSettings: unknown): Promise<ExportSettings> => {
      const id = idSchema.safeParse(rawId)
      const settings = exportSettingsSchema.safeParse(rawSettings)
      if (!id.success || !settings.success) throw invalidProjectArgs()
      return deps.getStore().saveExportSettings(id.data, settings.data)
    },
  )
}
