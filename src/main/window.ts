import { BrowserWindow, dialog, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import appIcon from '../../build/icon.png?asset'
import type { Settings } from '../shared/domain/settings'

const DARK_TITLEBAR = { color: '#18181A', symbolColor: '#E4E7ED', height: 40 }
const LIGHT_TITLEBAR = { color: '#F5F6F8', symbolColor: '#1C1E21', height: 40 }

function usesDarkTitlebar(settings: Settings): boolean {
  if (settings.theme === 'dark') return true
  if (settings.theme === 'light') return false
  return nativeTheme.shouldUseDarkColors
}

function titleBarTheme(settings: Settings): typeof DARK_TITLEBAR {
  return usesDarkTitlebar(settings) ? DARK_TITLEBAR : LIGHT_TITLEBAR
}

export function applyTitleBarTheme(window: BrowserWindow | null, settings: Settings): void {
  window?.setTitleBarOverlay(titleBarTheme(settings))
}

export function createMainWindow(settings: Settings): BrowserWindow {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const win = new BrowserWindow({
    width: Math.min(1600, workArea.width),
    height: Math.min(960, workArea.height),
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: '提瓦特映画',
    icon: appIcon,
    titleBarStyle: 'hidden',
    titleBarOverlay: titleBarTheme(settings),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.once('ready-to-show', () => win.show())

  const showLoadFailure = (): void => {
    dialog.showErrorBox('无法打开界面', '应用界面没有成功打开，请关闭并重新打开应用。')
  }

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL).catch(showLoadFailure)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html')).catch(showLoadFailure)
  }
  return win
}
