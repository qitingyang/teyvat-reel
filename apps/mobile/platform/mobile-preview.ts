import type {
  PlatformError,
  PlatformErrorCode,
  PlatformResult,
} from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import type { MobileExportPlan } from '../features/mobile-export-plan'
import { serializeMobileExportPlan } from '../features/mobile-export-plan'
import { mobileNative, sanitizeDiagnostic, type NativePreviewSnapshotValue } from './mobile-runtime'

type MobilePreviewStatus = 'loading' | 'ready' | 'playing' | 'ended' | 'failed'

export interface MobilePreviewSnapshot {
  readonly taskId: string
  readonly projectId: string
  readonly projectRevision: string
  readonly status: MobilePreviewStatus
  readonly positionMs: number
  readonly durationMs: number
  readonly playing: boolean
  readonly hasRenderedFrame: boolean
  readonly error: PlatformError | null
}

export interface MobilePreviewSurfaceRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface MobilePreviewPlatform {
  startPreview(
    plan: MobileExportPlan,
    projectId: string,
    projectRevision: string,
  ): Promise<PlatformResult<MobilePreviewSnapshot>>
  getPreviewTask(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>>
  seekPreview(
    taskId: string,
    positionMs: number,
    scrubbing: boolean,
  ): Promise<PlatformResult<MobilePreviewSnapshot>>
  setPreviewPlaying(
    taskId: string,
    playing: boolean,
  ): Promise<PlatformResult<MobilePreviewSnapshot>>
  attachPreviewSurface(
    taskId: string,
    rect: MobilePreviewSurfaceRect,
  ): Promise<PlatformResult<MobilePreviewSnapshot>>
  detachPreviewSurface(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>>
  releasePreviewTask(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>>
}

const ERROR_CODES: PlatformErrorCode[] = [
  'NOT_AUTHORIZED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'INVALID_INPUT',
  'UNSUPPORTED',
  'MEDIA_UNAVAILABLE',
  'MEDIA_DECODE_FAILED',
  'EXPORT_IN_PROGRESS',
  'EXPORT_FAILED',
  'IO_FAILED',
  'CANCELLED',
  'UNKNOWN',
]
const STATUSES: MobilePreviewStatus[] = ['loading', 'ready', 'playing', 'ended', 'failed']

function mapError(raw: NativePreviewSnapshotValue['error']): PlatformError | null {
  if (raw === null || raw === undefined) return null
  const code = (ERROR_CODES as string[]).includes(raw.code)
    ? (raw.code as PlatformErrorCode)
    : 'UNKNOWN'
  const message =
    typeof raw.message === 'string' && raw.message.length > 0
      ? raw.message
      : '预览暂时无法继续，请重试。'
  const diagnostic = sanitizeDiagnostic(raw.diagnostic)
  return diagnostic === undefined ? { code, message } : { code, message, diagnostic }
}

function finiteNumber(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback
}

function toSnapshot(raw: NativePreviewSnapshotValue): MobilePreviewSnapshot {
  const durationMs = Math.max(0, Math.round(finiteNumber(raw.durationMs)))
  const positionMs = Math.min(durationMs, Math.max(0, Math.round(finiteNumber(raw.positionMs))))
  return {
    taskId: raw.taskId,
    projectId: raw.projectId,
    projectRevision: raw.projectRevision,
    status: STATUSES.includes(raw.status) ? raw.status : 'failed',
    positionMs,
    durationMs,
    playing: raw.playing === true,
    hasRenderedFrame: raw.hasRenderedFrame === true,
    error: mapError(raw.error),
  }
}

function validTaskId(taskId: string): boolean {
  return taskId.length > 0
}

function validSurfaceRect(rect: MobilePreviewSurfaceRect): boolean {
  return (
    [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width > 0 &&
    rect.height > 0
  )
}

export class AndroidMobilePreviewPlatform implements MobilePreviewPlatform {
  async startPreview(
    plan: MobileExportPlan,
    projectId: string,
    projectRevision: string,
  ): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (projectId.length === 0 || projectRevision.length === 0) {
      return fail('INVALID_INPUT', '项目已发生变化，请重新打开项目后再预览。')
    }
    const started = await mobileNative.startPreview(
      serializeMobileExportPlan(plan),
      projectId,
      projectRevision,
    )
    if (!started.ok) return started
    return ok(toSnapshot(started.value))
  }

  async getPreviewTask(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    const snapshot = await mobileNative.getPreviewTask(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async seekPreview(
    taskId: string,
    positionMs: number,
    scrubbing: boolean,
  ): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    if (!Number.isFinite(positionMs)) return fail('INVALID_INPUT', '无法跳转到这个时间点，请重试。')
    const snapshot = await mobileNative.seekPreview(taskId, Math.max(0, positionMs), scrubbing)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async setPreviewPlaying(
    taskId: string,
    playing: boolean,
  ): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    const snapshot = await mobileNative.setPreviewPlaying(taskId, playing)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async attachPreviewSurface(
    taskId: string,
    rect: MobilePreviewSurfaceRect,
  ): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    if (!validSurfaceRect(rect)) return fail('INVALID_INPUT', '预览画面暂时无法显示，请重试。')
    const snapshot = await mobileNative.attachPreviewSurface(taskId, rect)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async detachPreviewSurface(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    const snapshot = await mobileNative.detachPreviewSurface(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async releasePreviewTask(taskId: string): Promise<PlatformResult<MobilePreviewSnapshot>> {
    if (!validTaskId(taskId)) return fail('NOT_FOUND', '当前预览已结束，请重新开始预览。')
    const snapshot = await mobileNative.releasePreviewTask(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }
}
