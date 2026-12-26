import { app, net, shell } from 'electron'
import { NsisUpdater, type UpdateCheckResult, type UpdateInfo } from 'electron-updater'
import { readdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { UpdateMode, UpdateSource, UpdateState } from '../../shared/domain/update'

const UPDATE_CHECK_TIMEOUT_MS = 15_000
const GITHUB_LATEST_RELEASE_URL = 'https://github.com/qitingyang/teyvat-reel/releases/latest'
const CNB_LATEST_RELEASE_URL = 'https://cnb.cool/qitingyang/teyvat-reel/-/releases/latest'
const CNB_RELEASE_TAG_PREFIX = '/qitingyang/teyvat-reel/-/releases/tag/'
const SOURCE_LABELS: Record<UpdateSource, string> = {
  cnb: 'CNB',
  github: 'GitHub',
}

export interface UpdaterService {
  getState(): UpdateState
  check(): Promise<UpdateState>
  download(): Promise<UpdateState>
  install(): void
  openReleasePage(): Promise<void>
}

interface SourceCandidate {
  source: UpdateSource
  updater: NsisUpdater
  info: UpdateInfo
  version: string
  hasUpdate: boolean
  fingerprint: string
}

interface SourceFailure {
  source: UpdateSource
  ok: false
  error: unknown
}

type SourceOutcome = ({ ok: true } & SourceCandidate) | SourceFailure

interface CnbRelease {
  version: string
  assetBaseUrl: string
}

interface DownloadResult {
  ok: boolean
  error?: unknown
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

function isNetworkError(cause: unknown): boolean {
  const lower = (cause instanceof Error ? cause.message : String(cause)).toLowerCase()
  return (
    lower.includes('update_check_timeout') ||
    lower.includes('net::err_') ||
    lower.includes('enotfound') ||
    lower.includes('eai_again') ||
    lower.includes('etimedout') ||
    lower.includes('econn') ||
    lower.includes('internet_disconnected')
  )
}

function isUnpublishedError(cause: unknown): boolean {
  const lower = (cause instanceof Error ? cause.message : String(cause)).toLowerCase()
  return (
    lower.includes('no published versions') ||
    lower.includes('尚未发布可用的正式版本') ||
    lower.includes('unable to find latest version') ||
    lower.includes('cannot find latest.yml') ||
    lower.includes('channel file not found')
  )
}

function describeCheckErrors(causes: unknown[]): string {
  if (causes.length > 0 && causes.every(isUnpublishedError)) {
    return '尚未发布可用的正式版本，暂时无法检查更新。'
  }
  if (causes.some(isNetworkError)) {
    return '无法连接更新服务，请检查网络后重试。'
  }
  return '暂时无法检查更新，请稍后重试。'
}

function describeDownloadErrors(causes: unknown[]): string {
  if (causes.some(isNetworkError)) {
    return '下载更新失败，请检查网络后重试。'
  }
  return '下载更新失败，请稍后重试。'
}

function normalizeVersion(value: string): string | null {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value.trim())
  if (match === null) return null
  return `${match[1]}.${match[2]}.${match[3]}`
}

function compareVersions(left: string, right: string): number {
  const leftParts = left.split('.').map(Number)
  const rightParts = right.split('.').map(Number)
  for (let index = 0; index < 3; index += 1) {
    const difference = (leftParts[index] ?? 0) - (rightParts[index] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}

function installerFingerprint(info: UpdateInfo): string | null {
  if (!Array.isArray(info.files)) return null
  const installers = info.files.filter((file) => /^[^\\/]+\.exe$/i.test(file.url))
  const file =
    installers.find((entry) => entry.url.toLowerCase().includes(process.arch.toLowerCase())) ??
    installers[0]
  if (
    file === undefined ||
    typeof file.size !== 'number' ||
    file.size <= 0 ||
    typeof file.sha512 !== 'string' ||
    file.sha512.trim().length === 0
  ) {
    return null
  }
  return `${file.url.toLowerCase()}\n${file.size}\n${file.sha512.trim()}`
}

function readVersionTag(info: UpdateInfo): string | null {
  const tag = (info as UpdateInfo & { tag?: unknown }).tag
  return typeof tag === 'string' ? tag : null
}

function createGithubUpdater(): NsisUpdater {
  const updater = new NsisUpdater({
    provider: 'github',
    owner: 'qitingyang',
    repo: 'teyvat-reel',
    releaseType: 'release',
  })
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowPrerelease = false
  updater.fullChangelog = false
  return updater
}

function createGenericUpdater(url: string): NsisUpdater {
  const updater = new NsisUpdater({
    provider: 'generic',
    url,
  })
  updater.autoDownload = false
  updater.autoInstallOnAppQuit = false
  updater.allowPrerelease = false
  updater.fullChangelog = false
  return updater
}

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('UPDATE_CHECK_TIMEOUT')), UPDATE_CHECK_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function checkUpdater(updater: NsisUpdater): Promise<UpdateCheckResult> {
  let emittedError: unknown = null
  let settled = false
  const onError = (cause: Error): void => {
    emittedError = cause
  }
  updater.on('error', onError)
  const observed = updater.checkForUpdates().then(
    (result) => {
      settled = true
      return result
    },
    (cause) => {
      settled = true
      throw cause
    },
  )
  try {
    const result = await withTimeout(observed)
    if (emittedError !== null) throw emittedError
    if (result === null) throw new Error('UPDATE_CHECK_UNAVAILABLE')
    return result
  } finally {
    const removeErrorListener = (): void => {
      updater.removeListener('error', onError)
    }
    if (settled) {
      removeErrorListener()
    } else {
      void observed.then(removeErrorListener, removeErrorListener)
    }
  }
}

function resolveCnbRelease(): Promise<CnbRelease> {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let request: ReturnType<typeof net.request> | null = null

    const finish = (error: Error | null, release?: CnbRelease): void => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      if (error === null) resolve(release!)
      else reject(error)
      request?.abort()
    }

    request = net.request({
      method: 'HEAD',
      url: CNB_LATEST_RELEASE_URL,
      redirect: 'manual',
      cache: 'no-store',
    })
    timer = setTimeout(() => {
      finish(new Error('UPDATE_CHECK_TIMEOUT'))
    }, UPDATE_CHECK_TIMEOUT_MS)
    request.on('redirect', (statusCode, _method, redirectUrl) => {
      try {
        if (statusCode < 300 || statusCode >= 400) {
          finish(new Error('CNB 最新版本地址不正确'))
          return
        }
        const target = new URL(redirectUrl, CNB_LATEST_RELEASE_URL)
        if (
          target.protocol !== 'https:' ||
          target.hostname !== 'cnb.cool' ||
          !target.pathname.startsWith(CNB_RELEASE_TAG_PREFIX)
        ) {
          finish(new Error('CNB 最新版本地址不正确'))
          return
        }
        const tag = decodeURIComponent(target.pathname.slice(CNB_RELEASE_TAG_PREFIX.length))
        const version = normalizeVersion(tag)
        if (version === null || tag !== `v${version}`) {
          finish(new Error('CNB 最新版本标记不正确'))
          return
        }
        const assetUrl = new URL(target.href)
        assetUrl.pathname = target.pathname.replace('/-/releases/tag/', '/-/releases/download/')
        assetUrl.search = ''
        assetUrl.hash = ''
        finish(null, { version, assetBaseUrl: assetUrl.href })
      } catch {
        finish(new Error('CNB 最新版本地址不正确'))
      }
    })
    request.on('response', (response) => {
      response.on('error', () => undefined)
      finish(new Error('尚未发布可用的正式版本'))
    })
    request.on('error', (cause) => {
      finish(cause instanceof Error ? cause : new Error(String(cause)))
    })
    request.end()
  })
}

async function checkCnb(): Promise<SourceOutcome> {
  try {
    const release = await resolveCnbRelease()
    const updater = createGenericUpdater(release.assetBaseUrl)
    const checked = await checkUpdater(updater)
    const version = normalizeVersion(checked.updateInfo.version)
    if (version === null || version !== release.version) {
      throw new Error('CNB 更新清单与发布标记不一致')
    }
    const fingerprint = installerFingerprint(checked.updateInfo)
    if (checked.isUpdateAvailable && fingerprint === null) {
      throw new Error('CNB 更新清单缺少安装包校验信息')
    }
    return {
      source: 'cnb',
      ok: true,
      updater,
      info: checked.updateInfo,
      version,
      hasUpdate: checked.isUpdateAvailable,
      fingerprint: fingerprint ?? '',
    }
  } catch (error) {
    return { source: 'cnb', ok: false, error }
  }
}

async function checkGithub(): Promise<SourceOutcome> {
  try {
    const updater = createGithubUpdater()
    const checked = await checkUpdater(updater)
    const version = normalizeVersion(checked.updateInfo.version)
    const tag = readVersionTag(checked.updateInfo)
    if (version === null || tag === null || normalizeVersion(tag) !== version) {
      throw new Error('GitHub 更新清单与发布标记不一致')
    }
    const fingerprint = installerFingerprint(checked.updateInfo)
    if (checked.isUpdateAvailable && fingerprint === null) {
      throw new Error('GitHub 更新清单缺少安装包校验信息')
    }
    return {
      source: 'github',
      ok: true,
      updater,
      info: checked.updateInfo,
      version,
      hasUpdate: checked.isUpdateAvailable,
      fingerprint: fingerprint ?? '',
    }
  } catch (error) {
    return { source: 'github', ok: false, error }
  }
}

function releaseLatestUrl(source: UpdateSource): string {
  return source === 'cnb' ? CNB_LATEST_RELEASE_URL : GITHUB_LATEST_RELEASE_URL
}

function releaseTagUrl(source: UpdateSource, version: string): string {
  const tag = encodeURIComponent(`v${version}`)
  return source === 'cnb'
    ? `https://cnb.cool/qitingyang/teyvat-reel/-/releases/tag/${tag}`
    : `https://github.com/qitingyang/teyvat-reel/releases/tag/${tag}`
}

export function createUpdaterService(
  notify: (state: UpdateState) => void,
  getPreferredSource: () => UpdateSource,
): UpdaterService {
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
    source: null,
    statusMessage: null,
    errorMessage: null,
    errorAction: null,
  }
  let selectedUpdate: SourceCandidate | null = null
  let candidates = new Map<UpdateSource, SourceCandidate>()
  let downloadReadyUpdater: NsisUpdater | null = null

  function emit(patch: Partial<UpdateState>): UpdateState {
    state = { ...state, ...patch }
    notify(state)
    return state
  }

  function clearProgress(): Partial<UpdateState> {
    return {
      percent: null,
      transferredBytes: null,
      totalBytes: null,
      bytesPerSecond: null,
    }
  }

  function clearSelection(): void {
    selectedUpdate = null
    candidates = new Map()
    downloadReadyUpdater = null
  }

  function getState(): UpdateState {
    return state
  }

  function findDownloadFallback(primary: SourceCandidate): SourceCandidate | null {
    const otherSource: UpdateSource = primary.source === 'cnb' ? 'github' : 'cnb'
    const fallback = candidates.get(otherSource)
    if (
      fallback === undefined ||
      !fallback.hasUpdate ||
      fallback.version !== primary.version ||
      fallback.fingerprint !== primary.fingerprint
    ) {
      return null
    }
    return fallback
  }

  async function downloadFrom(candidate: SourceCandidate): Promise<DownloadResult> {
    let emittedError: unknown = null
    let downloadedVersion: string | null = null
    const onError = (cause: Error): void => {
      emittedError = cause
    }
    const onProgress = (progress: {
      percent: number
      transferred: number
      total: number
      bytesPerSecond: number
    }): void => {
      if (state.phase !== 'downloading' || state.source !== candidate.source) return
      emit({
        percent: Math.min(100, Math.max(0, Math.round(progress.percent))),
        transferredBytes: progress.transferred,
        totalBytes: progress.total,
        bytesPerSecond: progress.bytesPerSecond,
      })
    }
    const onDownloaded = (info: UpdateInfo): void => {
      downloadedVersion = info.version
    }
    candidate.updater.on('error', onError)
    candidate.updater.on('download-progress', onProgress)
    candidate.updater.on('update-downloaded', onDownloaded)
    try {
      await candidate.updater.downloadUpdate()
      if (downloadedVersion !== candidate.version) {
        return { ok: false, error: new Error('UPDATE_DOWNLOAD_NOT_COMPLETED') }
      }
      return { ok: true }
    } catch (cause) {
      return { ok: false, error: emittedError ?? cause }
    } finally {
      candidate.updater.removeListener('error', onError)
      candidate.updater.removeListener('download-progress', onProgress)
      candidate.updater.removeListener('update-downloaded', onDownloaded)
    }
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
    clearSelection()
    emit({
      phase: 'checking',
      availableVersion: null,
      releaseNotes: null,
      source: null,
      statusMessage: '正在检查 CNB 与 GitHub…',
      errorMessage: null,
      errorAction: null,
      ...clearProgress(),
    })

    const outcomes = await Promise.all([checkCnb(), checkGithub()])
    const successful = outcomes.filter(
      (outcome): outcome is { ok: true } & SourceCandidate => outcome.ok,
    )
    const failures = outcomes.filter((outcome): outcome is SourceFailure => !outcome.ok)
    const available = successful.filter((candidate) => candidate.hasUpdate)

    if (available.length === 0) {
      if (successful.length === 0) {
        emit({
          phase: 'error',
          source: null,
          statusMessage: null,
          errorMessage: describeCheckErrors(failures.map((failure) => failure.error)),
          errorAction: 'check',
          ...clearProgress(),
        })
        return state
      }
      const githubChecked = successful.some((candidate) => candidate.source === 'github')
      emit({
        phase: 'up-to-date',
        availableVersion: null,
        releaseNotes: null,
        source: null,
        statusMessage: githubChecked ? null : 'GitHub 暂时无法连接，可能仍有新版本。',
        errorMessage: null,
        errorAction: null,
        ...clearProgress(),
      })
      return state
    }

    candidates = new Map(successful.map((candidate) => [candidate.source, candidate]))
    available.sort((left, right) => compareVersions(right.version, left.version))
    const highestVersion = available[0].version
    const tied = available.filter((candidate) => candidate.version === highestVersion)
    const cnb = tied.find((candidate) => candidate.source === 'cnb')
    const github = tied.find((candidate) => candidate.source === 'github')
    const preferred = getPreferredSource()
    let chosen = tied[0]
    let statusMessage: string | null = null

    if (cnb !== undefined && github !== undefined) {
      if (cnb.fingerprint !== github.fingerprint) {
        chosen = github
        statusMessage = 'CNB 与 GitHub 的同版本更新文件不一致，已改用 GitHub。'
      } else {
        chosen = preferred === 'cnb' ? cnb : github
      }
    } else if (chosen.source !== preferred) {
      const preferredFailed = failures.some((failure) => failure.source === preferred)
      statusMessage = preferredFailed
        ? `${SOURCE_LABELS[preferred]} 暂时不可用，已改用 ${SOURCE_LABELS[chosen.source]}。`
        : `将使用版本较新的 ${SOURCE_LABELS[chosen.source]}。`
    }

    const githubFailed = failures.some((failure) => failure.source === 'github')
    if (chosen.source === 'cnb' && githubFailed) {
      statusMessage =
        preferred === 'github'
          ? 'GitHub 暂时不可用，已改用 CNB；可能还有尚未同步到 CNB 的版本。'
          : 'GitHub 暂时无法连接，将使用 CNB；可能还有尚未同步到 CNB 的版本。'
    }

    selectedUpdate = chosen
    const githubNotes =
      chosen.source === 'cnb'
        ? successful.find(
            (candidate) => candidate.source === 'github' && candidate.version === chosen.version,
          )?.info.releaseNotes
        : null
    emit({
      phase: 'available',
      availableVersion: chosen.version,
      releaseNotes:
        normalizeReleaseNotes(chosen.info.releaseNotes) ?? normalizeReleaseNotes(githubNotes),
      source: chosen.source,
      statusMessage,
      errorMessage: null,
      errorAction: null,
      ...clearProgress(),
    })
    return state
  }

  async function download(): Promise<UpdateState> {
    if (mode !== 'installed' || selectedUpdate === null) return state
    const canRetry = state.phase === 'error' && state.errorAction === 'download'
    if (state.phase !== 'available' && !canRetry) return state

    const primary = selectedUpdate
    const errors: unknown[] = []
    downloadReadyUpdater = null
    emit({
      phase: 'downloading',
      source: primary.source,
      statusMessage: null,
      percent: 0,
      transferredBytes: 0,
      totalBytes: null,
      bytesPerSecond: null,
      errorMessage: null,
      errorAction: null,
    })

    const firstAttempt = await downloadFrom(primary)
    if (firstAttempt.ok) {
      downloadReadyUpdater = primary.updater
      emit({
        phase: 'downloaded',
        source: primary.source,
        availableVersion: primary.version,
        releaseNotes: normalizeReleaseNotes(primary.info.releaseNotes) ?? state.releaseNotes,
        statusMessage: null,
        percent: 100,
        transferredBytes: state.totalBytes,
        bytesPerSecond: null,
        errorMessage: null,
        errorAction: null,
      })
      return state
    }
    errors.push(firstAttempt.error)

    const fallback = findDownloadFallback(primary)
    if (fallback !== null) {
      emit({
        phase: 'downloading',
        source: fallback.source,
        statusMessage: `${SOURCE_LABELS[primary.source]} 下载未成功，正在从 ${SOURCE_LABELS[fallback.source]} 重试。`,
        percent: 0,
        transferredBytes: 0,
        totalBytes: null,
        bytesPerSecond: null,
        errorMessage: null,
        errorAction: null,
      })
      const secondAttempt = await downloadFrom(fallback)
      if (secondAttempt.ok) {
        downloadReadyUpdater = fallback.updater
        emit({
          phase: 'downloaded',
          source: fallback.source,
          availableVersion: fallback.version,
          releaseNotes: normalizeReleaseNotes(fallback.info.releaseNotes) ?? state.releaseNotes,
          statusMessage: `${SOURCE_LABELS[primary.source]} 下载未成功，已改用 ${SOURCE_LABELS[fallback.source]}。`,
          percent: 100,
          transferredBytes: state.totalBytes,
          bytesPerSecond: null,
          errorMessage: null,
          errorAction: null,
        })
        return state
      }
      errors.push(secondAttempt.error)
      emit({
        phase: 'error',
        source: fallback.source,
        statusMessage: null,
        errorMessage: describeDownloadErrors(errors),
        errorAction: 'download',
        ...clearProgress(),
      })
      return state
    }

    emit({
      phase: 'error',
      source: primary.source,
      statusMessage: null,
      errorMessage: describeDownloadErrors(errors),
      errorAction: 'download',
      ...clearProgress(),
    })
    return state
  }

  function install(): void {
    if (mode !== 'installed' || state.phase !== 'downloaded' || downloadReadyUpdater === null) {
      return
    }
    downloadReadyUpdater.quitAndInstall(true, true)
  }

  async function openReleasePage(): Promise<void> {
    if (mode === 'development') return
    const source = state.source ?? getPreferredSource()
    const version =
      state.availableVersion === null ? null : normalizeVersion(state.availableVersion)
    await shell.openExternal(
      version === null ? releaseLatestUrl(source) : releaseTagUrl(source, version),
    )
  }

  return { getState, check, download, install, openReleasePage }
}
