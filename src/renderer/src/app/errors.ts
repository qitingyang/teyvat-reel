const IPC_ERROR_PREFIX = /^Error invoking remote method '[^']*':\s*/
const TECHNICAL_ERROR_TEXT =
  /(?:Error:|TypeError|ReferenceError|SyntaxError|RangeError|DOMException|NotSupportedError|\[object |undefined|null|NaN|\b(?:EPERM|ENOENT|EACCES|EBUSY|ENOSPC|EROFS|EISDIR|ENOTDIR|ETIMEDOUT|ECONNREFUSED)\b|[A-Za-z]:\\|\\\\|\.json\b|\bJSON\b|\bHTTP\s*\d{3}\b|\b(?:schema|stack|IPC|URL|URI|codec|avc1|localhost|ZodError|AggregateError|MediaProbeError|ProjectDataError|AbortError)\b|"(?:code|path|message|issues|minimum|maximum)"\s*:|^\s*\[\s*\{)/i
const CHINESE_TEXT = /[\u3400-\u9fff]/

export function errorMessage(cause: unknown, fallback = '操作没有完成，请稍后重试。'): string {
  const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
  const message = raw
    .trim()
    .replace(IPC_ERROR_PREFIX, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  if (message === '' || !CHINESE_TEXT.test(message) || TECHNICAL_ERROR_TEXT.test(message)) {
    return fallback
  }
  return message
}
