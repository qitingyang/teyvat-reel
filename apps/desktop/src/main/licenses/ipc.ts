import { app, ipcMain, shell } from 'electron'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { API_CHANNELS } from '../../shared/api'

function noticesPath(): string {
  if (app.isPackaged) return join(dirname(app.getPath('exe')), 'THIRD_PARTY_NOTICES.txt')
  return join(app.getAppPath(), 'THIRD_PARTY_NOTICES.txt')
}

export function registerLicenseIpc(): void {
  ipcMain.handle(API_CHANNELS.licenses.openNotices, async (): Promise<void> => {
    const path = noticesPath()
    if (!existsSync(path)) throw new Error('未找到开源许可文件，请重新安装应用。')
    const message = await shell.openPath(path)
    if (message !== '') throw new Error('无法打开开源许可文件，请稍后重试。')
  })
}
