import type {
  LibraryAccess,
  LibraryAsset,
  LibraryIssue,
  LibraryIssueCode,
  LibraryItemKind,
  LibraryPlatform,
  LibraryView,
  PlatformResult,
} from '@teyvat-reel/platform-contracts'
import { ok } from '@teyvat-reel/platform-contracts'
import { mobileNative, type NativeLibrarySnapshotValue } from './mobile-runtime'

const ITEM_KINDS: LibraryItemKind[] = ['clip', 'voice', 'bgm', 'element']
const ISSUE_CODES: LibraryIssueCode[] = [
  'DIRECTORY_NOT_SELECTED',
  'AUTHORIZATION_REQUIRED',
  'DIRECTORY_UNAVAILABLE',
  'PARTIAL_SCAN',
  'CUSTOM_LIBRARY_UNAVAILABLE',
]

function toIssueCode(code: string): LibraryIssueCode {
  return (ISSUE_CODES as string[]).includes(code) ? (code as LibraryIssueCode) : 'PARTIAL_SCAN'
}

function toAccess(snapshot: NativeLibrarySnapshotValue): LibraryAccess {
  const state = snapshot.access?.state
  if (state === 'granted' || state === 'required' || state === 'unavailable') {
    return { state, message: snapshot.access.message ?? null }
  }
  return { state: 'unavailable', message: '暂时无法检查素材包，请重新选择素材包。' }
}

function toAsset(item: NativeLibrarySnapshotValue['items'][number]): LibraryAsset | null {
  if (!ITEM_KINDS.includes(item.kind)) return null
  if (typeof item.id !== 'string' || item.id.length === 0) return null
  return {
    id: item.id,
    kind: item.kind,
    label: typeof item.label === 'string' ? item.label : '未命名素材',
    group: typeof item.group === 'string' ? item.group : null,
    character: typeof item.character === 'string' ? item.character : null,
    durationSeconds:
      typeof item.durationMs === 'number' && item.durationMs > 0
        ? Math.round(item.durationMs) / 1000
        : null,
    relativeRef: typeof item.relativeRef === 'string' ? item.relativeRef : null,
    available: item.available === true,
    issue: typeof item.issue === 'string' ? item.issue : null,
  }
}

function toView(snapshot: NativeLibrarySnapshotValue): LibraryView {
  const items: LibraryAsset[] = []
  for (const item of snapshot.items ?? []) {
    const mapped = toAsset(item)
    if (mapped !== null) items.push(mapped)
  }
  const issues: LibraryIssue[] = []
  for (const issue of snapshot.issues ?? []) {
    if (typeof issue.message !== 'string') continue
    issues.push({
      code: toIssueCode(issue.code),
      message: issue.message,
      ...(typeof issue.assetId === 'string' ? { assetId: issue.assetId } : {}),
    })
  }
  return {
    access: toAccess(snapshot),
    items,
    issues,
    scannedAt:
      typeof snapshot.scannedAt === 'string' && snapshot.scannedAt.length > 0
        ? snapshot.scannedAt
        : new Date().toISOString(),
  }
}

/** 目录授权 URI 只留在原生侧；此适配器不读取、拼接或回写 URI。 */
export class MobileLibraryPlatform implements LibraryPlatform {
  private view: LibraryView | null = null

  latestView(): LibraryView | null {
    return this.view
  }

  async checkAuthorization(): Promise<PlatformResult<LibraryAccess>> {
    const access = await mobileNative.getLibraryAccess()
    if (!access.ok) return access
    return ok(access.value)
  }

  async chooseDirectory(): Promise<PlatformResult<LibraryView | null>> {
    const chosen = await mobileNative.chooseMediaDirectory()
    if (!chosen.ok) return chosen
    if (chosen.value === null) return ok(null)
    const view = toView(chosen.value)
    this.view = view
    return ok(view)
  }

  async scan(): Promise<PlatformResult<LibraryView>> {
    const scanned = await mobileNative.scanMediaDirectory()
    if (!scanned.ok) return scanned
    const view = toView(scanned.value)
    this.view = view
    return ok(view)
  }
}
