import type {
  ExportArtifact,
  ExportPhase,
  ExportPlatform,
  ExportProgress,
  ExportRequest,
  ExportTaskSnapshot,
  ExportTaskStatus,
  PlatformError,
  PlatformErrorCode,
  PlatformResult,
} from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import {
  buildMobileExportPlan,
  serializeMobileExportPlan,
  type MobileExportPlan,
  type MobileExportSpecification,
} from '../features/mobile-export-plan'
import { mobileNative, sanitizeDiagnostic, type NativeExportSnapshotValue } from './mobile-runtime'
import type { MobileLibraryPlatform } from './mobile-library'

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
const STATUSES: ExportTaskStatus[] = ['queued', 'running', 'completed', 'cancelled', 'failed']
const PHASES: ExportPhase[] = ['preparing', 'rendering', 'saving', 'done']

function mapError(raw: NativeExportSnapshotValue['error']): PlatformError | null {
  if (raw === null || raw === undefined) return null
  const code = (ERROR_CODES as string[]).includes(raw.code)
    ? (raw.code as PlatformErrorCode)
    : 'UNKNOWN'
  const message =
    typeof raw.message === 'string' && raw.message.length > 0 ? raw.message : '导出失败，请重试。'
  const diagnostic = sanitizeDiagnostic(raw.diagnostic)
  return diagnostic === undefined ? { code, message } : { code, message, diagnostic }
}

function toProgress(raw: NativeExportSnapshotValue['progress']): ExportProgress {
  const phase = PHASES.includes(raw.phase) ? raw.phase : 'preparing'
  const total = Math.max(0, Math.round(raw.total))
  const completed = Math.min(total, Math.max(0, Math.round(raw.completed)))
  const percent = Math.min(100, Math.max(0, Math.round(raw.percent)))
  return { phase, completed, total, percent }
}

function toArtifact(raw: NativeExportSnapshotValue['artifact']): ExportArtifact | null {
  if (raw === null || raw === undefined) return null
  return {
    fileName: raw.fileName,
    mimeType: 'video/mp4',
    width: raw.width,
    height: raw.height,
    durationSeconds: Math.round(raw.durationMs) / 1000,
  }
}

function toSnapshot(raw: NativeExportSnapshotValue): ExportTaskSnapshot {
  const status = STATUSES.includes(raw.status) ? raw.status : 'failed'
  return {
    taskId: raw.taskId,
    projectId: raw.projectId,
    projectRevision: raw.projectRevision,
    status,
    progress: toProgress(raw.progress),
    artifact: toArtifact(raw.artifact),
    exportedFile:
      raw.exportedFile === null || raw.exportedFile === undefined
        ? null
        : {
            fileName: raw.exportedFile.fileName,
            width: raw.exportedFile.width,
            height: raw.exportedFile.height,
            durationSeconds: Math.round(raw.exportedFile.durationMs) / 1000,
            displayLocation: raw.exportedFile.displayLocation ?? null,
          },
    error: mapError(raw.error),
  }
}

/** 导出前先由共享规则生成中立计划；原生媒体对象只留在 Media3 桥内部。 */
export class MobileExportPlatform implements ExportPlatform {
  constructor(private library: MobileLibraryPlatform) {}

  async prepareExport(
    document: ExportRequest['document'],
  ): Promise<PlatformResult<MobileExportSpecification>> {
    const view = this.library.latestView()
    const target = buildMobileExportPlan(document, view)
    if (!target.ok) return target
    const encoding = await mobileNative.resolveVideoEncoding(
      target.value.width,
      target.value.height,
      target.value.fps,
    )
    if (!encoding.ok) return encoding
    const width = Math.floor(encoding.value.width)
    const height = Math.floor(encoding.value.height)
    if (width < 2 || height < 2) {
      return fail('UNSUPPORTED', '当前设备暂不支持导出视频，请更新系统或更换设备后重试。')
    }
    if (width === target.value.width && height === target.value.height) {
      return ok({
        plan: target.value,
        targetWidth: target.value.width,
        targetHeight: target.value.height,
        encoderName: encoding.value.encoderName,
      })
    }
    const adjusted = buildMobileExportPlan(document, view, { width, height })
    if (!adjusted.ok) return adjusted
    if (adjusted.value.width !== width || adjusted.value.height !== height) {
      return fail('UNSUPPORTED', '当前设备无法稳定导出成片，请重新检查后再试。')
    }
    return ok({
      plan: adjusted.value,
      targetWidth: target.value.width,
      targetHeight: target.value.height,
      encoderName: encoding.value.encoderName,
    })
  }

  async startExport(
    request: ExportRequest,
    preparedPlan?: MobileExportPlan,
  ): Promise<PlatformResult<ExportTaskSnapshot>> {
    if (request.projectId !== request.document.id) {
      return fail('INVALID_INPUT', '项目已发生变化，请重新打开导出页面后再试。')
    }
    let plan = preparedPlan
    if (plan === undefined) {
      const built = buildMobileExportPlan(request.document, this.library.latestView())
      if (!built.ok) return built
      plan = built.value
    }
    const started = await mobileNative.startExport(
      serializeMobileExportPlan(plan),
      request.projectId,
      request.projectRevision,
    )
    if (!started.ok) return started
    return ok(toSnapshot(started.value))
  }

  async getExportTask(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>> {
    if (typeof taskId !== 'string' || taskId.length === 0) {
      return fail('NOT_FOUND', '当前导出已结束，请重新导出。')
    }
    const snapshot = await mobileNative.getExportTask(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async cancelExport(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>> {
    if (typeof taskId !== 'string' || taskId.length === 0) {
      return fail('NOT_FOUND', '当前导出已结束，请重新导出。')
    }
    const snapshot = await mobileNative.cancelExport(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }

  async saveExportResult(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>> {
    if (typeof taskId !== 'string' || taskId.length === 0) {
      return fail('NOT_FOUND', '当前导出已结束，请重新导出。')
    }
    const snapshot = await mobileNative.saveExportResult(taskId)
    if (!snapshot.ok) return snapshot
    return ok(toSnapshot(snapshot.value))
  }
}
