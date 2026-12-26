import { app, BrowserWindow, dialog, nativeTheme } from 'electron'
import { mkdir } from 'node:fs/promises'
import { API_CHANNELS } from '../shared/api'
import { customCharacterIdFromKey } from '../shared/domain/custom-library'
import type { LibrarySnapshot } from '../shared/domain/library'
import {
  DEFAULT_SETTINGS,
  settingsSchema,
  type Settings,
  type SettingsSnapshot,
} from '../shared/domain/settings'
import { registerExportIpc } from './export/ipc'
import { createExportWriter } from './export/writer'
import { createCustomLibrary } from './library/custom-library'
import { registerCustomLibraryIpc, registerLibraryIpc } from './library/ipc'
import { createAssetRoots, registerAssetProtocol, registerAssetScheme } from './library/protocol'
import { scanUnifiedLibrary } from './library/scan'
import { registerLicenseIpc } from './licenses/ipc'
import { prepareProjectDataRoot } from './projects/data'
import { registerProjectsIpc } from './projects/ipc'
import { createProjectStore, createProjectStoreGate, type ProjectStore } from './projects/store'
import { registerSettingsIpc } from './settings/ipc'
import { createSettingsStore, normalizeSettings, validateSettingsPaths } from './settings/store'
import { registerUpdateIpc } from './update/ipc'
import { createUpdaterService } from './update/updater'
import { applyTitleBarTheme, createMainWindow } from './window'

const hasSingleInstanceLock = app.requestSingleInstanceLock()

let materialRoot: string | null = null
let settingsState: Settings = DEFAULT_SETTINGS
let settingsError: string | null = null
let projectStore: ProjectStore
let mainWindow: BrowserWindow | null = null

function effectiveProjectDataRoot(settings: Settings): string {
  return settings.projectDataRoot ?? app.getPath('userData')
}

function snapshot(): SettingsSnapshot {
  return {
    ...settingsState,
    effectiveProjectDataRoot: effectiveProjectDataRoot(settingsState),
    settingsError,
  }
}

function updateTitleBarTheme(): void {
  applyTitleBarTheme(mainWindow, settingsState)
}

if (!hasSingleInstanceLock) {
  app.quit()
} else {
  registerAssetScheme()

  app.on('second-instance', () => {
    const win = mainWindow
    if (win === null) return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  })

  nativeTheme.on('updated', updateTitleBarTheme)

  void app
    .whenReady()
    .then(async () => {
      const userData = app.getPath('userData')
      await mkdir(userData, { recursive: true })
      const customLibrary = createCustomLibrary(userData)
      await customLibrary.initialize()

      const settingsStore = createSettingsStore(userData)
      const loaded = await settingsStore.load()
      let settings = loaded.settings
      settingsError = loaded.error ?? null
      if (settingsError === null) {
        try {
          await validateSettingsPaths(settings, userData)
        } catch {
          settings = DEFAULT_SETTINGS
          settingsError = '已保存的设置无法使用，已恢复默认设置。'
        }
      }

      settingsState = settings
      materialRoot = settings.materialRoot
      projectStore = createProjectStore(effectiveProjectDataRoot(settings))
      const projectGate = createProjectStoreGate(() => projectStore)

      let settingsQueue: Promise<void> = Promise.resolve()
      const applySettings = (next: unknown): Promise<SettingsSnapshot> => {
        const run = settingsQueue.then(async () => {
          const validated = normalizeSettings(settingsSchema.parse(next))
          await validateSettingsPaths(validated, userData)

          return projectGate.enqueue(async () => {
            const oldProjectRoot = effectiveProjectDataRoot(settingsState)
            const newProjectRoot = effectiveProjectDataRoot(validated)
            if (oldProjectRoot !== newProjectRoot) {
              try {
                await prepareProjectDataRoot(oldProjectRoot, newProjectRoot)
              } catch (error) {
                throw new Error('无法把项目保存到新位置，请确认新文件夹可以写入后重试。', {
                  cause: error,
                })
              }
            }

            await settingsStore.save(validated)

            settingsState = validated
            materialRoot = validated.materialRoot
            settingsError = null
            if (oldProjectRoot !== newProjectRoot) {
              projectStore = createProjectStore(newProjectRoot)
            }
            updateTitleBarTheme()
            return snapshot()
          })
        })
        settingsQueue = run.then(
          () => undefined,
          () => undefined,
        )
        return run
      }

      const scan = async (): Promise<LibrarySnapshot> => {
        const referenceCounts = await projectGate.enqueue(async () => {
          const counts = new Map<string, number>()
          const summaries = await projectStore.list().catch(() => null)
          if (summaries === null) return counts
          await Promise.all(
            summaries.map(async ({ id }) => {
              try {
                const project = await projectStore.read(id)
                const ids = new Set<string>()
                for (const traveler of project.travelers) {
                  for (const character of Object.values(traveler.picks)) {
                    const customId = customCharacterIdFromKey(character)
                    if (customId !== null) ids.add(customId)
                  }
                }
                for (const customId of ids) {
                  counts.set(customId, (counts.get(customId) ?? 0) + 1)
                }
              } catch {
                return
              }
            }),
          )
          return counts
        })
        const custom = await customLibrary.scan(referenceCounts)
        return scanUnifiedLibrary(materialRoot, custom)
      }

      registerAssetProtocol(() =>
        createAssetRoots(materialRoot, effectiveProjectDataRoot(settingsState), customLibrary.root),
      )
      registerLicenseIpc()
      registerSettingsIpc({ getSnapshot: snapshot, apply: applySettings })
      registerLibraryIpc({
        getSettings: () => settingsState,
        applySettings,
        scan,
      })
      registerCustomLibraryIpc({ customLibrary, scan })
      registerProjectsIpc({ getStore: () => projectGate.store })
      registerExportIpc({
        writer: createExportWriter(),
        getSettings: () => settingsState,
        getExportDir: () => settingsState.exportDir,
        getProjectRoot: () => effectiveProjectDataRoot(settingsState),
        applySettings,
      })
      const updater = createUpdaterService(
        (state) => {
          for (const window of BrowserWindow.getAllWindows()) {
            if (!window.isDestroyed()) {
              window.webContents.send(API_CHANNELS.update.changed, state)
            }
          }
        },
        () => settingsState.updateSource,
      )
      registerUpdateIpc(updater)

      const win = createMainWindow(settingsState)
      mainWindow = win
      win.on('closed', () => {
        if (mainWindow === win) mainWindow = null
      })
    })
    .catch(() => {
      dialog.showErrorBox(
        '无法启动',
        '应用启动时遇到问题，请重新打开应用。如果仍然无法启动，请重新安装。',
      )
      app.quit()
    })

  app.on('window-all-closed', () => app.quit())
}
