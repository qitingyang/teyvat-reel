import { dialog, ipcMain } from 'electron'
import { API_CHANNELS } from '../../shared/api'
import type { SettingsSnapshot } from '../../shared/domain/settings'

interface SettingsIpcDeps {
  getSnapshot: () => SettingsSnapshot
  apply: (settings: unknown) => Promise<SettingsSnapshot>
}

export function registerSettingsIpc(deps: SettingsIpcDeps): void {
  ipcMain.handle(API_CHANNELS.settings.get, (): SettingsSnapshot => deps.getSnapshot())

  ipcMain.handle(
    API_CHANNELS.settings.save,
    async (_event, settings: unknown): Promise<SettingsSnapshot> => deps.apply(settings),
  )

  ipcMain.handle(API_CHANNELS.settings.pickFolder, async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: '选择文件夹',
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0] ?? null
  })
}
