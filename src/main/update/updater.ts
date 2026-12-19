import { app, shell } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'
import { readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { UpdateAction, UpdateMode, UpdateState } from '../../shared/domain/update'

const RELEASES_URL = 'https://github.com/qitingyang/teyvat-reel/releases/latest'

export interface UpdaterService {
  getState(): UpdateState
  check(): Promise<UpdateState>
  download(): Promise<UpdateState>
  install(): void
  openReleasePage(): Promise<void>
}

function detectMode(): UpdateMode {
  if (!app.isPackaged) return 'development'
  try {
    const executableDir = dirname(process.execPath)
    const hasUninstaller = readdirSync(executableDir).some(
      (name) => name.startsWith('Uninstall ') && name.toLowerCase().endsWith('.exe'),
    )
    return hasUninstaller ? 'installed' : 'portable'
  } catch {
    return 'portable'
  }
}

function normalizeReleaseNotes(notes: UpdateInfo['releaseNotes']): string | null {
  if (notes === null || notes === undefined) return null
  const raw = Array.isArray(notes)
    ? notes
        .map((entry) => (entry.note ?? '').trim())
        .filter((entry) => entry.length > 0)
        .join('\n\n')
    : notes.trim()
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|li|h[1-6]|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text.length > 0 ? text : null
}

function describeError(cause: unknown, action: UpdateAction): string {
  const message = (cause instanceof Error ? cause.message : String(cause)).trim()
  const lower = message.toLowerCase()
  if (
    lower.includes('no published versions on github') ||
    lower.includes('unable to find latest version') ||
    lower.includes('cannot find latest.yml') ||
    lower.includes('channel file not found')
  ) {
    return '尚未发布可用的正式版本，暂时无法检查更新。'
  }
  if (
    lower.includes('net::err_') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('etimedout') ||
    lower.includes('econn') ||
    lower.includes('internet_disconnected')
  ) {
    return '无法连接更新服务，请检查网络后重试。'
  }
  return action === 'download' ? '下载更新失败，请稍后重试。' : '检查更新失败，请稍后重试。'
}

export function createUpdaterService(notify: (state: UpdateState) => void): UpdaterService {
  const mode = detectMode()

  let state: UpdateState = {
    mode,
    phase: 'idle',
    currentVersion: app.getVersion(),
    availableVersion: null,
    releaseNotes: null,
    percent: null,
    transferredBytes: null,
    totalBytes: null,
    bytesPerSecond: null,
    errorMessage: null,
    errorAction: null,
  }
  let activeAction: UpdateAction | null = null

  function emit(patch: Partial<UpdateState>): UpdateState {
    state = { ...state, ...patch }
    notify(state)
    return state
  }

  function clearProgress(): Partial<UpdateState> {
    return { percent: null, transferredBytes: null, totalBytes: null, bytesPerSecond: null }
  }

  function fail(cause: unknown): void {
    const action = activeAction ?? 'check'
    emit({
      phase: 'error',
      errorMessage: describeError(cause, action),
      errorAction: action,
      ...clearProgress(),
    })
  }

  if (mode !== 'development') {
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = false

    autoUpdater.on('checking-for-update', () => {
      emit({ phase: 'checking', errorMessage: null, errorAction: null })
    })
    autoUpdater.on('update-available', (info) => {
      emit({
        phase: 'available',
        availableVersion: info.version,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes),
        ...clearProgress(),
        errorMessage: null,
        errorAction: null,
      })
    })
    autoUpdater.on('update-not-available', () => {
      emit({
        phase: 'up-to-date',
        availableVersion: null,
        releaseNotes: null,
        ...clearProgress(),
        errorMessage: null,
        errorAction: null,
      })
    })
    autoUpdater.on('download-progress', (progress) => {
      if (state.phase !== 'downloading') return
      emit({
        percent: Math.min(100, Math.max(0, Math.round(progress.percent))),
        transferredBytes: progress.transferred,
        totalBytes: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      })
    })
    autoUpdater.on('update-downloaded', (info) => {
      emit({
        phase: 'downloaded',
        availableVersion: info.version,
        releaseNotes: normalizeReleaseNotes(info.releaseNotes) ?? state.releaseNotes,
        percent: 100,
        transferredBytes: state.totalBytes,
        bytesPerSecond: null,
        errorMessage: null,
        errorAction: null,
      })
    })
    autoUpdater.on('error', (cause) => {
      fail(cause)
    })
  }

  function getState(): UpdateState {
    return state
  }

  async function check(): Promise<UpdateState> {
    if (mode === 'development') return state
    if (
      state.phase === 'checking' ||
      state.phase === 'downloading' ||
      state.phase === 'downloaded'
    ) {
      return state
    }
    emit({
      phase: 'checking',
      errorMessage: null,
      errorAction: null,
      ...clearProgress(),
    })
    activeAction = 'check'
    try {
      const result = await autoUpdater.checkForUpdates()
      if (result === null && getState().phase === 'checking') {
        emit({
          phase: 'error',
          errorMessage: '暂时无法检查更新，请稍后重试。',
          errorAction: 'check',
        })
      }
    } catch (cause) {
      if (state.phase !== 'error') fail(cause)
    } finally {
      activeAction = null
    }
    return state
  }

  async function download(): Promise<UpdateState> {
    if (mode !== 'installed') return state
    const canRetry = state.phase === 'error' && state.errorAction === 'download'
    if (state.phase !== 'available' && !canRetry) return state
    emit({
      phase: 'downloading',
      percent: 0,
      transferredBytes: 0,
      totalBytes: null,
      bytesPerSecond: null,
      errorMessage: null,
      errorAction: null,
    })
    activeAction = 'download'
    try {
      await autoUpdater.downloadUpdate()
    } catch (cause) {
      if (state.phase !== 'error') fail(cause)
    } finally {
      activeAction = null
    }
    return state
  }

  function install(): void {
    if (mode !== 'installed' || state.phase !== 'downloaded') return
    autoUpdater.quitAndInstall(false, true)
  }

  async function openReleasePage(): Promise<void> {
    if (mode === 'development') return
    await shell.openExternal(RELEASES_URL)
  }

  return { getState, check, download, install, openReleasePage }
}
