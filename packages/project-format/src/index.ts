import { z } from 'zod'
import {
  ID_PATTERN,
  MAX_PROJECT_NAME,
  LEGACY_PROJECT_VERSION,
  legacyProjectSchema,
  projectSchema,
  type Project,
} from '@teyvat-reel/domain/project'
import {
  BITRATE_PRESETS,
  DEFAULT_EXPORT_SETTINGS,
  FRAME_RATES,
  RESOLUTION_PRESETS,
  type ExportSettings,
} from '@teyvat-reel/domain/export-rules'

export { DEFAULT_EXPORT_SETTINGS }

/** 当前写入磁盘的项目文档版本；旧版单个 project.json 的 version=1 只用于迁移。 */
export const CURRENT_PROJECT_FORMAT_VERSION = 2

export { LEGACY_PROJECT_VERSION }

export type ProjectFormatErrorCode =
  | 'INVALID_PROJECT_DOCUMENT'
  | 'UNSUPPORTED_PROJECT_VERSION'
  | 'PROJECT_MIGRATION_FAILED'
  | 'FORBIDDEN_PLATFORM_FIELD'

export interface ProjectFormatIssue {
  /** 点号/方括号路径，根节点为空字符串。 */
  path: string
  message: string
}

/** 可安全展示给用户的格式错误；原始异常对象不会进入页面。 */
export class ProjectFormatError extends Error {
  readonly code: ProjectFormatErrorCode
  readonly issues: readonly ProjectFormatIssue[]

  constructor(
    code: ProjectFormatErrorCode,
    message: string,
    issues: readonly ProjectFormatIssue[] = [],
  ) {
    super(message)
    this.name = 'ProjectFormatError'
    this.code = code
    this.issues = issues
  }

  get userMessage(): string {
    if (this.issues.length === 0) return this.message
    const detail = this.issues.map((issue) => `${issue.path || '项目文档'}：${issue.message}`)
    return `${this.message}\n${detail.join('\n')}`
  }
}

const timestampSchema = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/,
    '时间必须是 ISO 8601 UTC 格式（YYYY-MM-DDTHH:mm:ss.sssZ）',
  )
  .refine((value) => Number.isFinite(Date.parse(value)), '时间不是有效的日期')

export type JsonPrimitive = string | number | boolean | null
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
)

export const exportSettingsSchema: z.ZodType<ExportSettings> = z
  .object({
    resolution: z.enum(RESOLUTION_PRESETS.map((preset) => preset.id) as [string, ...string[]]),
    frameRate: z.union([z.literal(FRAME_RATES[0]), z.literal(FRAME_RATES[1])]),
    bitratePreset: z.enum(BITRATE_PRESETS.map((preset) => preset.id) as [string, ...string[]]),
  })
  .strict() as z.ZodType<ExportSettings>

export const projectDocumentSchema = z
  .object({
    formatVersion: z.literal(CURRENT_PROJECT_FORMAT_VERSION),
    id: z.string().regex(ID_PATTERN, '项目 ID 必须是 12 位小写十六进制字符'),
    name: z.string().trim().min(1, '项目名称不能为空').max(MAX_PROJECT_NAME, '项目名称过长'),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    content: projectSchema,
    exportSettings: exportSettingsSchema.default(DEFAULT_EXPORT_SETTINGS),
    extensions: z.record(z.string(), jsonValueSchema).default({}),
  })
  .strict()

/** 磁盘中的当前项目文档。内容与平台无关，不保存路径、URI、设备或平台缓存。 */
export type ProjectDocument = z.infer<typeof projectDocumentSchema>

export interface ProjectMigrationContext {
  /** 存储层知道的项目 ID；缺少时为旧内容派生稳定 ID。 */
  id?: string
  name?: string
  createdAt?: string
  updatedAt?: string
}

const LEGACY_TIMESTAMP = '1970-01-01T00:00:00.000Z'
const PLACEHOLDER_NAME = '未命名项目'

const PLATFORM_VALUE_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'Windows 绝对路径', pattern: /(?:^|[^A-Za-z0-9])[A-Za-z]:[\\/]/ },
  { label: 'UNC 网络路径', pattern: /(?:^|[^\\])\\\\[^\\]/ },
  { label: 'content:// URI', pattern: /content:\/\//i },
  { label: 'asset:// URL', pattern: /asset:\/\//i },
  { label: 'file:// URL', pattern: /file:\/\//i },
  {
    label: 'Android 原生 URI 或文件 API',
    pattern:
      /android\.(?:net\.Uri|content\.ContentResolver|os\.Environment|os\.Build|provider\.MediaStore)|DocumentFile|ParcelFileDescriptor|FileProvider|MediaStore\./i,
  },
  {
    label: 'Android 应用私有目录或外部存储绝对路径',
    pattern: /(?:^|[^A-Za-z0-9])\/(?:data|storage|sdcard|tmp|var|home|Users|private|system|etc)\//,
  },
  { label: '临时目录变量', pattern: /%TEMP%|%TMP%|%LOCALAPPDATA%|AppData[\\/]Local/i },
]

const FORBIDDEN_EXTENSION_KEYS = new Set([
  'deviceid',
  'imei',
  'androidid',
  'macaddress',
  'serialnumber',
  'nativehandle',
  'nativeobject',
  'nativepointer',
  'filedescriptor',
  'contenturi',
  'cachepath',
  'cachedpath',
  'temppath',
  'tempfile',
  'tempdir',
  'absolutepath',
  'assetsurl',
])

function isForbiddenKey(key: string): boolean {
  const normalized = key.replace(/[-_\s]/g, '').toLowerCase()
  if (FORBIDDEN_EXTENSION_KEYS.has(normalized)) return true
  return /^(?:native|platform|device|content|asset|file|local)?(?:handle|object|pointer|descriptor|uri|url)$/.test(
    normalized,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatPath(segments: readonly PropertyKey[]): string {
  let result = ''
  for (const segment of segments) {
    if (typeof segment === 'number') result += `[${segment}]`
    else if (result === '') result = String(segment)
    else result += `.${String(segment)}`
  }
  return result
}

function formatZodIssue(issue: {
  path: readonly PropertyKey[]
  code: string
  message: string
  keys?: readonly string[]
}): ProjectFormatIssue {
  let message = issue.message
  if (issue.code === 'unrecognized_keys' && issue.keys !== undefined && issue.keys.length > 0) {
    message = `未知字段：${issue.keys.join('、')}`
  } else if (issue.code === 'invalid_type' && issue.message.includes('received undefined')) {
    message = '缺少必填字段'
  } else if (issue.code === 'invalid_type') {
    const expected = /expected (\w+)/.exec(issue.message)?.[1]
    const received = /received (\w+)/.exec(issue.message)?.[1]
    if (expected !== undefined) {
      message = `字段类型错误：期望 ${expected}${received ? `，实际 ${received}` : ''}`
    }
  } else if (issue.code === 'too_small' || issue.code === 'too_big') {
    const origin = (issue as { origin?: string }).origin
    if (origin === 'string') message = issue.code === 'too_small' ? '内容过短或为空' : '内容过长'
    else if (origin === 'array')
      message = issue.code === 'too_small' ? '至少需要一项' : '项目数量过多'
    else if (origin === 'number')
      message = issue.code === 'too_small' ? '数值小于允许范围' : '数值超出允许范围'
  }
  return { path: formatPath(issue.path), message }
}

function issuesFromZodError(error: z.ZodError): ProjectFormatIssue[] {
  return error.issues.map((issue) =>
    formatZodIssue({
      path: issue.path,
      code: issue.code,
      message: issue.message,
      keys:
        issue.code === 'unrecognized_keys' && 'keys' in issue && Array.isArray(issue.keys)
          ? issue.keys
          : undefined,
    }),
  )
}

function scanPlatformFields(
  value: unknown,
  path: PropertyKey[],
  issues: ProjectFormatIssue[],
): void {
  if (typeof value === 'string') {
    for (const { label, pattern } of PLATFORM_VALUE_PATTERNS) {
      if (pattern.test(value)) {
        issues.push({
          path: formatPath(path),
          message: `不能保存${label}；请改用稳定逻辑 ID 或包内相对引用`,
        })
      }
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanPlatformFields(item, [...path, index], issues))
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenKey(key)) {
      issues.push({
        path: formatPath([...path, key]),
        message: '不能保存设备信息、原生句柄、平台 URI 或临时路径字段',
      })
    }
    scanPlatformFields(key, [...path, key], issues)
    scanPlatformFields(child, [...path, key], issues)
  }
}

function assertNoPlatformFields(document: ProjectDocument): ProjectDocument {
  const issues: ProjectFormatIssue[] = []
  scanPlatformFields(document, [], issues)
  if (issues.length > 0) {
    throw new ProjectFormatError(
      'FORBIDDEN_PLATFORM_FIELD',
      '项目文件包含只属于某个平台的路径、URI、设备信息或原生对象，已拒绝读取或写入。',
      issues,
    )
  }
  return document
}

function sortJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((item) => sortJson(item))
  if (value !== null && typeof value === 'object') {
    const sorted: { [key: string]: JsonValue } = {}
    for (const key of Object.keys(value).sort()) sorted[key] = sortJson(value[key])
    return sorted
  }
  return value
}

function versionLabel(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return '未知'
}

function unsupportedVersionError(value: unknown): ProjectFormatError {
  return new ProjectFormatError(
    'UNSUPPORTED_PROJECT_VERSION',
    `不支持的项目格式版本：${versionLabel(value)}；当前支持格式版本 ${CURRENT_PROJECT_FORMAT_VERSION}，并可从旧版本 ${LEGACY_PROJECT_VERSION} 迁移。`,
  )
}

function invalidDocument(error: z.ZodError): ProjectFormatError {
  return new ProjectFormatError(
    'INVALID_PROJECT_DOCUMENT',
    '项目文件格式不正确，无法读取。',
    issuesFromZodError(error),
  )
}

function validateCurrentDocument(input: unknown): ProjectDocument {
  const result = projectDocumentSchema.safeParse(input)
  if (!result.success) throw invalidDocument(result.error)
  return assertNoPlatformFields(result.data)
}

/** 只解析当前格式；旧版必须先迁移，未知版本必须给出可诊断错误。 */
export function parseProjectDocument(input: unknown): ProjectDocument {
  if (!isRecord(input)) {
    throw new ProjectFormatError('INVALID_PROJECT_DOCUMENT', '项目文件必须是一个 JSON 对象。')
  }
  if (!('formatVersion' in input)) {
    if ('version' in input) {
      throw new ProjectFormatError(
        'UNSUPPORTED_PROJECT_VERSION',
        `检测到旧版项目内容（version ${versionLabel(input.version)}），请先通过 migrateProjectDocument 迁移。`,
      )
    }
    throw new ProjectFormatError('INVALID_PROJECT_DOCUMENT', '项目文件缺少 formatVersion。', [
      { path: 'formatVersion', message: '缺少必填字段' },
    ])
  }
  if (input.formatVersion !== CURRENT_PROJECT_FORMAT_VERSION) {
    throw unsupportedVersionError(input.formatVersion)
  }
  return validateCurrentDocument(input)
}

/** 固定键序、UTF-8 与末尾换行，保证同一文档得到稳定字符串。 */
export function serializeProjectDocument(document: ProjectDocument): string {
  const parsed = parseProjectDocument(document)
  return `${JSON.stringify(parsed, null, 2)}\n`
}

function deriveLegacyId(project: Project): string {
  const serialized = JSON.stringify(sortJson(JSON.parse(JSON.stringify(project)) as JsonValue))
  const output: string[] = []
  for (let round = 0; round < 3; round += 1) {
    let hash = (0x811c9dc5 ^ Math.imul(round + 1, 0x9e3779b9)) >>> 0
    for (let index = 0; index < serialized.length; index += 1) {
      hash ^= serialized.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193) >>> 0
    }
    output.push(hash.toString(16).padStart(8, '0'))
  }
  return output.join('').slice(0, 12)
}

function validateMigrationContext(context: ProjectMigrationContext): {
  id: string | undefined
  name: string
  createdAt: string | undefined
  updatedAt: string | undefined
} {
  if (context.id !== undefined && !ID_PATTERN.test(context.id)) {
    throw new ProjectFormatError('PROJECT_MIGRATION_FAILED', '迁移旧版项目失败：项目 ID 无效。', [
      { path: 'id', message: '项目 ID 必须是 12 位小写十六进制字符' },
    ])
  }
  let name = PLACEHOLDER_NAME
  if (context.name !== undefined) {
    const trimmed = context.name.trim()
    if (trimmed.length === 0 || trimmed.length > MAX_PROJECT_NAME) {
      throw new ProjectFormatError('PROJECT_MIGRATION_FAILED', '迁移旧版项目失败：项目名称无效。', [
        { path: 'name', message: `项目名称长度必须在 1–${MAX_PROJECT_NAME} 个字符之间` },
      ])
    }
    name = trimmed
  }
  for (const [key, value] of [
    ['createdAt', context.createdAt],
    ['updatedAt', context.updatedAt],
  ] as const) {
    if (value === undefined) continue
    if (!timestampSchema.safeParse(value).success) {
      throw new ProjectFormatError('PROJECT_MIGRATION_FAILED', '迁移旧版项目失败：时间字段无效。', [
        { path: key, message: '时间必须是 ISO 8601 UTC 格式（YYYY-MM-DDTHH:mm:ss.sssZ）' },
      ])
    }
  }
  return { id: context.id, name, createdAt: context.createdAt, updatedAt: context.updatedAt }
}

/** 仅迁移旧版 v1；当前格式幂等，未知版本必须报错而不是静默丢数据。 */
export function migrateProjectDocument(
  input: unknown,
  context: ProjectMigrationContext = {},
): ProjectDocument {
  if (!isRecord(input)) {
    throw new ProjectFormatError('INVALID_PROJECT_DOCUMENT', '项目文件必须是一个 JSON 对象。')
  }
  if (input.formatVersion === CURRENT_PROJECT_FORMAT_VERSION) {
    return parseProjectDocument(input)
  }
  if ('formatVersion' in input) throw unsupportedVersionError(input.formatVersion)

  if (!('version' in input)) {
    throw new ProjectFormatError('INVALID_PROJECT_DOCUMENT', '项目文件缺少格式版本。', [
      { path: 'formatVersion', message: '缺少必填字段' },
    ])
  }
  if (input.version !== LEGACY_PROJECT_VERSION) {
    throw new ProjectFormatError(
      'UNSUPPORTED_PROJECT_VERSION',
      `不支持的项目格式版本：${versionLabel(input.version)}；当前支持格式版本 ${CURRENT_PROJECT_FORMAT_VERSION}，并可从旧版本 ${LEGACY_PROJECT_VERSION} 迁移。`,
    )
  }

  const legacy = legacyProjectSchema.safeParse(input)
  if (!legacy.success) {
    throw new ProjectFormatError(
      'INVALID_PROJECT_DOCUMENT',
      '旧版项目文件格式不正确，无法迁移。',
      issuesFromZodError(legacy.error),
    )
  }

  const validated = validateMigrationContext(context)
  const updatedAt = validated.updatedAt ?? validated.createdAt ?? LEGACY_TIMESTAMP
  const createdAt = validated.createdAt ?? validated.updatedAt ?? LEGACY_TIMESTAMP
  const { version: _legacyVersion, ...content } = legacy.data
  void _legacyVersion
  const document: ProjectDocument = {
    formatVersion: CURRENT_PROJECT_FORMAT_VERSION,
    id: validated.id ?? deriveLegacyId(content),
    name: validated.name,
    createdAt,
    updatedAt,
    content,
    exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
    extensions: {},
  }
  return validateCurrentDocument(document)
}

/** 仅返回可展示的安全文案，不能泄露本机路径或原生异常。 */
export function describeProjectFormatError(error: unknown): string {
  if (error instanceof ProjectFormatError) return error.userMessage
  return '项目文件暂时无法读取，请确认文件完整后重试。'
}
