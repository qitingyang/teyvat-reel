import { ipcMain } from 'electron'
import { dirname } from 'node:path'
import { z } from 'zod'
import { API_CHANNELS } from '../../shared/api'
import type { Settings, SettingsSnapshot } from '../../shared/domain/settings'
import type { ExportWriter } from './writer'

interface ExportIpcDeps {
  writer: ExportWriter
  getSettings: () => Settings
  getExportDir: () => string | null
  getProjectRoot: () => string
  applySettings: (settings: unknown) => Promise<SettingsSnapshot>
}

const chunkSchema = z.object({
  data: z.instanceof(Uint8Array),
  position: z.number().int().nonnegative(),
})

export function registerExportIpc(deps: ExportIpcDeps): void {
  ipcMain.handle(API_CHANNELS.export.begin, async (): Promise<string | null> => {
    const filePath = await deps.writer.begin(
      () => deps.getSettings().materialRoot,
      deps.getExportDir,
      deps.getProjectRoot,
    )
    if (filePath !== null) {
      const directory = dirname(filePath)
      if (directory !== deps.getExportDir()) {
        await deps
          .applySettings({ ...deps.getSettings(), exportDir: directory })
          .catch(() => undefined)
      }
    }
    return filePath
  })

  ipcMain.handle(API_CHANNELS.export.append, async (_event, chunk: unknown): Promise<void> => {
    const parsed = chunkSchema.safeParse(chunk)
    if (!parsed.success) throw new Error('导出未能继续，请重试。')
    await deps.writer.append(parsed.data.data, parsed.data.position)
  })

  ipcMain.handle(API_CHANNELS.export.end, (): Promise<void> => deps.writer.end())
  ipcMain.handle(API_CHANNELS.export.cancel, (): Promise<void> => deps.writer.cancel())
}
