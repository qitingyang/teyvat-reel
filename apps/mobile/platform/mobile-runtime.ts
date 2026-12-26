import {
  attachPreviewSurface,
  cancelExport,
  cleanupCardImages,
  chooseMediaDirectory,
  cropCardImage,
  detachPreviewSurface,
  getExportTask,
  getLibraryAccess,
  getPreviewTask,
  getAudioWaveform,
  getVideoThumbnails,
  initialize,
  inspectCardImage,
  pickCardImage,
  releasePreviewTask,
  removeCardImage,
  resolveVideoEncoding,
  saveExportResult,
  scanMediaDirectory,
  seekPreview,
  setPreviewPlaying,
  startExport,
  startPreview,
  type NativeCallback,
  type NativeCallbackResult,
  type NativeAccess,
  type NativeCardInspection,
  type NativeCardPick,
  type NativeEmpty,
  type NativeExportSnapshot,
  type NativeLibrarySnapshot,
  type NativePreviewSnapshot,
  type NativeThumbnailBatch,
  type NativeVideoEncoding,
  type NativeWaveformResult,
} from '@/uni_modules/teyvat-media'
import type { PlatformErrorCode, PlatformResult } from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'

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

const SAFE_DIAGNOSTIC = /^[A-Za-z_][A-Za-z0-9_.]{0,79}$/

export function sanitizeDiagnostic(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  if (SAFE_DIAGNOSTIC.test(trimmed)) return trimmed
  const separator = trimmed.indexOf(':')
  if (separator <= 0) return undefined
  const prefix = trimmed.slice(0, separator).trim()
  return prefix.includes('.') && SAFE_DIAGNOSTIC.test(prefix) ? prefix : undefined
}

function mapNativeError<T>(response: NativeCallbackResult<T>): PlatformResult<T> {
  const error = response.error
  const rawCode = typeof error?.code === 'string' ? error.code : ''
  const code: PlatformErrorCode = (ERROR_CODES as string[]).includes(rawCode)
    ? (rawCode as PlatformErrorCode)
    : 'UNKNOWN'
  const message =
    typeof error?.message === 'string' && error.message.length > 0
      ? error.message
      : '当前操作暂时无法完成，请稍后重试。'
  const diagnostic = sanitizeDiagnostic(error?.diagnostic)
  return fail(code, message, diagnostic)
}

function callNativeRaw<T>(
  invoke: (callback: NativeCallback<T>) => void,
): Promise<PlatformResult<T>> {
  return new Promise<PlatformResult<T>>((resolve) => {
    try {
      invoke((response: NativeCallbackResult<T>) => {
        if (response !== null && response !== undefined && response.ok) {
          resolve(ok(response.value as T))
        } else {
          resolve(mapNativeError<T>(response))
        }
      })
    } catch {
      resolve(fail('UNKNOWN', '当前操作暂时无法完成，请重新打开应用后再试。', 'bridgethrow'))
    }
  })
}

let initializationPromise: Promise<PlatformResult<NativeEmpty>> | null = null

function initializeMobileRuntime(): Promise<PlatformResult<NativeEmpty>> {
  if (initializationPromise === null) {
    const pending = callNativeRaw<NativeEmpty>((callback) => initialize(callback))
    initializationPromise = pending.then((result) => {
      if (!result.ok && initializationPromise === pending) initializationPromise = null
      return result
    })
  }
  return initializationPromise
}

function callNative<T>(invoke: (callback: NativeCallback<T>) => void): Promise<PlatformResult<T>> {
  return initializeMobileRuntime().then((ready) => {
    if (!ready.ok) return ready
    return callNativeRaw(invoke)
  })
}

function callNativeEmpty(
  invoke: (callback: NativeCallback<NativeEmpty>) => void,
): Promise<PlatformResult<null>> {
  return callNative<NativeEmpty>(invoke).then((result) => {
    if (result.ok) return ok(null)
    return result
  })
}

export const mobileNative = {
  initialize(): Promise<PlatformResult<NativeEmpty>> {
    return initializeMobileRuntime()
  },
  getLibraryAccess(): Promise<PlatformResult<NativeAccess>> {
    return callNative<NativeAccess>((callback) => getLibraryAccess(callback))
  },
  chooseMediaDirectory(): Promise<PlatformResult<NativeLibrarySnapshot | null>> {
    return callNative<NativeLibrarySnapshot | null>((callback) => chooseMediaDirectory(callback))
  },
  scanMediaDirectory(): Promise<PlatformResult<NativeLibrarySnapshot>> {
    return callNative<NativeLibrarySnapshot>((callback) => scanMediaDirectory(callback))
  },
  startExport(
    planJson: string,
    projectId: string,
    projectRevision: string,
  ): Promise<PlatformResult<NativeExportSnapshot>> {
    return callNative<NativeExportSnapshot>((callback) =>
      startExport({ planJson, projectId, projectRevision }, callback),
    )
  },
  resolveVideoEncoding(
    width: number,
    height: number,
    frameRate: number,
  ): Promise<PlatformResult<NativeVideoEncoding>> {
    return callNative<NativeVideoEncoding>((callback) =>
      resolveVideoEncoding({ width, height, frameRate }, callback),
    )
  },
  getExportTask(taskId: string): Promise<PlatformResult<NativeExportSnapshot>> {
    return callNative<NativeExportSnapshot>((callback) => getExportTask({ taskId }, callback))
  },
  cancelExport(taskId: string): Promise<PlatformResult<NativeExportSnapshot>> {
    return callNative<NativeExportSnapshot>((callback) => cancelExport({ taskId }, callback))
  },
  saveExportResult(taskId: string): Promise<PlatformResult<NativeExportSnapshot>> {
    return callNative<NativeExportSnapshot>((callback) => saveExportResult({ taskId }, callback))
  },
  startPreview(
    planJson: string,
    projectId: string,
    projectRevision: string,
  ): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) =>
      startPreview({ planJson, projectId, projectRevision }, callback),
    )
  },
  getPreviewTask(taskId: string): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) => getPreviewTask({ taskId }, callback))
  },
  seekPreview(
    taskId: string,
    positionMs: number,
    scrubbing: boolean,
  ): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) =>
      seekPreview({ taskId, positionMs, scrubbing }, callback),
    )
  },
  setPreviewPlaying(
    taskId: string,
    playing: boolean,
  ): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) =>
      setPreviewPlaying({ taskId, playing }, callback),
    )
  },
  attachPreviewSurface(
    taskId: string,
    rect: { x: number; y: number; width: number; height: number },
  ): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) =>
      attachPreviewSurface({ taskId, ...rect }, callback),
    )
  },
  detachPreviewSurface(taskId: string): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) =>
      detachPreviewSurface({ taskId }, callback),
    )
  },
  releasePreviewTask(taskId: string): Promise<PlatformResult<NativePreviewSnapshot>> {
    return callNative<NativePreviewSnapshot>((callback) => releasePreviewTask({ taskId }, callback))
  },
  pickCardImage(): Promise<PlatformResult<NativeCardPick | null>> {
    return callNative<NativeCardPick | null>((callback) => pickCardImage(callback))
  },
  inspectCardImage(fileName: string): Promise<PlatformResult<NativeCardInspection>> {
    return callNative<NativeCardInspection>((callback) => inspectCardImage({ fileName }, callback))
  },
  cropCardImage(
    sourceFileName: string,
    crop: { x: number; y: number; width: number; height: number },
  ): Promise<PlatformResult<NativeCardPick>> {
    return callNative<NativeCardPick>((callback) =>
      cropCardImage(
        {
          sourceFileName,
          x: crop.x,
          y: crop.y,
          width: crop.width,
          height: crop.height,
        },
        callback,
      ),
    )
  },
  cleanupCardImages(referencedFileNames: string[]): Promise<PlatformResult<NativeEmpty>> {
    return callNative<NativeEmpty>((callback) =>
      cleanupCardImages({ referencedFileNames }, callback),
    )
  },
  removeCardImage(fileName: string): Promise<PlatformResult<null>> {
    return callNativeEmpty((callback) => removeCardImage({ fileName }, callback))
  },
  getVideoThumbnails(
    assetId: string,
    timesMs: readonly number[],
  ): Promise<PlatformResult<NativeThumbnailBatch>> {
    return callNative<NativeThumbnailBatch>((callback) =>
      getVideoThumbnails({ assetId, timesMs: timesMs.slice() }, callback),
    )
  },
  getAudioWaveform(
    assetId: string,
    buckets: number,
    mode: 'peak' | 'rms',
  ): Promise<PlatformResult<NativeWaveformResult>> {
    return callNative<NativeWaveformResult>((callback) =>
      getAudioWaveform({ assetId, buckets, mode }, callback),
    )
  },
}

export type NativeLibrarySnapshotValue = NativeLibrarySnapshot
export type NativeExportSnapshotValue = NativeExportSnapshot
export type NativePreviewSnapshotValue = NativePreviewSnapshot
