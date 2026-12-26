/** 不向页面抛原生异常；消息可直接展示，诊断不得包含路径、URI、素材或凭据。 */
export const PLATFORM_ERROR_CODES = [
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
] as const

export type PlatformErrorCode = (typeof PLATFORM_ERROR_CODES)[number]

export interface PlatformError {
  readonly code: PlatformErrorCode
  readonly message: string
  readonly diagnostic?: string
}

export type PlatformResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PlatformError }

export function ok<T>(value: T): PlatformResult<T> {
  return { ok: true, value }
}

export function fail<T = never>(
  code: PlatformErrorCode,
  message: string,
  diagnostic?: string,
): PlatformResult<T> {
  const error: PlatformError =
    diagnostic !== undefined && diagnostic.length > 0
      ? { code, message, diagnostic }
      : { code, message }
  return { ok: false, error }
}
