import type { ProjectDocument } from '@teyvat-reel/project-format'
import type { PlatformError, PlatformResult } from './result'

export type ExportTaskStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'
export type ExportPhase = 'preparing' | 'rendering' | 'saving' | 'done'

export interface ExportRequest {
  readonly document: ProjectDocument
  readonly projectId: string
  readonly projectRevision: string
}

export interface ExportProgress {
  readonly phase: ExportPhase
  /** 已完成的工作单元，取值 0..total；不使用本机时间或帧路径作为结构字段。 */
  readonly completed: number
  readonly total: number
  readonly percent: number
}

export interface ExportArtifact {
  readonly fileName: string
  readonly mimeType: 'video/mp4'
  readonly width: number
  readonly height: number
  readonly durationSeconds: number
}

export interface ExportedFile {
  readonly fileName: string
  readonly width: number
  readonly height: number
  readonly durationSeconds: number
  /** 仅用于用户可见提示，不得回写项目 JSON。 */
  readonly displayLocation: string | null
}

export interface ExportTaskSnapshot {
  readonly taskId: string
  readonly projectId: string
  readonly projectRevision: string
  readonly status: ExportTaskStatus
  readonly progress: ExportProgress
  readonly artifact: ExportArtifact | null
  readonly exportedFile: ExportedFile | null
  readonly error: PlatformError | null
}

/**
 * `startExport` 立即返回快照；未知任务返回 `NOT_FOUND`，结束快照至少保留到会话结束。
 * `cancelExport` 幂等；已完成或失败的任务保持原状态。
 * `saveExportResult` 仅适用于已完成且有产物的任务，重复保存不得重复写文件。
 */
export interface ExportPlatform {
  startExport(request: ExportRequest): Promise<PlatformResult<ExportTaskSnapshot>>
  getExportTask(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>>
  cancelExport(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>>
  saveExportResult(taskId: string): Promise<PlatformResult<ExportTaskSnapshot>>
}
