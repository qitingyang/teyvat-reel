declare module '@/uni_modules/teyvat-media' {
  export interface NativeError {
    code: string
    message: string
    diagnostic?: string
  }

  export interface NativeCallbackResult<T> {
    ok: boolean
    value?: T
    error?: NativeError
  }

  export interface NativeAccess {
    state: 'granted' | 'required' | 'unavailable'
    message: string | null
  }

  export interface NativeLibraryAsset {
    id: string
    kind: 'clip' | 'voice' | 'bgm' | 'element'
    label: string
    group: string | null
    character: string | null
    durationMs: number | null
    relativeRef: string | null
    available: boolean
    issue: string | null
  }

  export interface NativeLibrarySnapshot {
    access: NativeAccess
    items: NativeLibraryAsset[]
    issues: { code: string; message: string; assetId?: string }[]
    scannedAt: string
  }

  export interface NativeExportProgress {
    phase: 'preparing' | 'rendering' | 'saving' | 'done'
    completed: number
    total: number
    percent: number
  }

  export interface NativeExportArtifact {
    fileName: string
    mimeType: string
    width: number
    height: number
    durationMs: number
  }

  export interface NativeExportSnapshot {
    taskId: string
    projectId: string
    projectRevision: string
    status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed'
    progress: NativeExportProgress
    artifact: NativeExportArtifact | null
    exportedFile: {
      fileName: string
      width: number
      height: number
      durationMs: number
      displayLocation: string | null
    } | null
    error: NativeError | null
  }

  export interface NativeVideoEncoding {
    width: number
    height: number
    encoderName: string
  }

  export interface NativePreviewSnapshot {
    taskId: string
    projectId: string
    projectRevision: string
    status: 'loading' | 'ready' | 'playing' | 'ended' | 'failed'
    positionMs: number
    durationMs: number
    playing: boolean
    hasRenderedFrame: boolean
    error: NativeError | null
  }

  export type NativeCallback<T> = (result: NativeCallbackResult<T>) => void

  export type NativeEmpty = {
    ok: boolean
  }

  export function initialize(callback: NativeCallback<NativeEmpty>): void
  export function getLibraryAccess(callback: NativeCallback<NativeAccess>): void
  export function chooseMediaDirectory(callback: NativeCallback<NativeLibrarySnapshot | null>): void
  export function scanMediaDirectory(callback: NativeCallback<NativeLibrarySnapshot>): void

  export function startExport(
    option: { planJson: string; projectId: string; projectRevision: string },
    callback: NativeCallback<NativeExportSnapshot>,
  ): void
  export function resolveVideoEncoding(
    option: { width: number; height: number; frameRate: number },
    callback: NativeCallback<NativeVideoEncoding>,
  ): void
  export function getExportTask(
    option: { taskId: string },
    callback: NativeCallback<NativeExportSnapshot>,
  ): void
  export function cancelExport(
    option: { taskId: string },
    callback: NativeCallback<NativeExportSnapshot>,
  ): void
  export function saveExportResult(
    option: { taskId: string },
    callback: NativeCallback<NativeExportSnapshot>,
  ): void

  export function startPreview(
    option: { planJson: string; projectId: string; projectRevision: string },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function getPreviewTask(
    option: { taskId: string },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function seekPreview(
    option: { taskId: string; positionMs: number; scrubbing: boolean },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function setPreviewPlaying(
    option: { taskId: string; playing: boolean },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function attachPreviewSurface(
    option: { taskId: string; x: number; y: number; width: number; height: number },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function detachPreviewSurface(
    option: { taskId: string },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void
  export function releasePreviewTask(
    option: { taskId: string },
    callback: NativeCallback<NativePreviewSnapshot>,
  ): void

  export interface NativeCardPick {
    fileName: string
  }

  export interface NativeCardInspection {
    width: number
    height: number
    previewDataUri: string
  }

  export function pickCardImage(callback: NativeCallback<NativeCardPick | null>): void
  export function cleanupCardImages(
    option: { referencedFileNames: string[] },
    callback: NativeCallback<NativeEmpty>,
  ): void
  export function inspectCardImage(
    option: { fileName: string },
    callback: NativeCallback<NativeCardInspection>,
  ): void
  export function cropCardImage(
    option: { sourceFileName: string; x: number; y: number; width: number; height: number },
    callback: NativeCallback<NativeCardPick>,
  ): void
  export function removeCardImage(
    option: { fileName: string },
    callback: NativeCallback<NativeEmpty>,
  ): void

  export interface NativeThumbnailFrame {
    timeMs: number
    dataUri: string
  }

  export interface NativeThumbnailBatch {
    frames: NativeThumbnailFrame[]
  }

  export interface NativeWaveformResult {
    peaks: number[]
  }

  export function getVideoThumbnails(
    option: { assetId: string; timesMs: number[] },
    callback: NativeCallback<NativeThumbnailBatch>,
  ): void
  export function getAudioWaveform(
    option: { assetId: string; buckets: number; mode: 'peak' | 'rms' },
    callback: NativeCallback<NativeWaveformResult>,
  ): void
}
