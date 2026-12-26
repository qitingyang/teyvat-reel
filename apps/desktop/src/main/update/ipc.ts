import { ipcMain } from 'electron'
import { API_CHANNELS } from '../../shared/api'
import type { UpdateState } from '../../shared/domain/update'
import type { UpdaterService } from './updater'

export function registerUpdateIpc(updater: UpdaterService): void {
  ipcMain.handle(API_CHANNELS.update.getState, (): UpdateState => updater.getState())
  ipcMain.handle(API_CHANNELS.update.check, (): Promise<UpdateState> => updater.check())
  ipcMain.handle(API_CHANNELS.update.download, (): Promise<UpdateState> => updater.download())
  ipcMain.handle(API_CHANNELS.update.install, (): void => updater.install())
  ipcMain.handle(API_CHANNELS.update.openReleasePage, (): Promise<void> =>
    updater.openReleasePage(),
  )
}
