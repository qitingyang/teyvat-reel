import {
  DEFAULT_BGM_GAIN_DB,
  DEFAULT_GAP,
  DEFAULT_PROGRESS_BAR_PLACEMENT,
  ELEMENTS,
  MAX_PROJECT_NAME,
  defaultLayout,
  isTravelerCount,
  layoutCapacity,
  missingPicks,
  type Project,
  type ProjectSummary,
  type Traveler,
} from '@teyvat-reel/domain'
import {
  CURRENT_PROJECT_FORMAT_VERSION,
  DEFAULT_EXPORT_SETTINGS,
  describeProjectFormatError,
  migrateProjectDocument,
  parseProjectDocument,
  serializeProjectDocument,
  type ProjectDocument,
} from '@teyvat-reel/project-format'
import type {
  PlatformResult,
  ProjectCreateInput,
  ProjectStoragePlatform,
} from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import { readStoredValue, removeStoredValue, writeStoredValue } from './uni-storage'

const INDEX_KEY = 'tr:projects:v2'
const PROJECT_KEY_PREFIX = 'tr:project:v2:'
const ID_PATTERN = /^[0-9a-f]{12}$/

type IndexEntry = {
  id: string
  name: string
  updatedAt: string
}

type VersionProbe = {
  formatVersion?: unknown
}

function randomHex(length: number): string {
  let result = ''
  while (result.length < length) {
    result += Math.floor(Math.random() * 0x100000000)
      .toString(16)
      .padStart(8, '0')
  }
  return result.slice(0, length)
}

function projectKey(id: string): string {
  return `${PROJECT_KEY_PREFIX}${id}`
}

function summarize(document: ProjectDocument): ProjectSummary {
  const capacity = layoutCapacity(document.content.layout)
  const incomplete = document.content.travelers.filter(
    (traveler) => missingPicks(traveler).length > 0,
  ).length
  return {
    id: document.id,
    name: document.name,
    updatedAt: document.updatedAt,
    travelerCount: document.content.travelers.length,
    capacity,
    error: incomplete > 0 ? `还有 ${incomplete} 位旅行者没有选齐角色` : null,
  }
}

/** 项目文档只保存格式数据，不保存目录路径或授权 URI。 */
export class MobileProjectStorage implements ProjectStoragePlatform {
  private readIndex(): IndexEntry[] {
    const raw = readStoredValue<unknown>(INDEX_KEY)
    if (!Array.isArray(raw)) return []
    const entries: IndexEntry[] = []
    for (const candidate of raw) {
      if (typeof candidate !== 'object' || candidate === null) continue
      const entry = candidate as Partial<IndexEntry>
      if (
        typeof entry.id === 'string' &&
        ID_PATTERN.test(entry.id) &&
        typeof entry.name === 'string' &&
        typeof entry.updatedAt === 'string'
      ) {
        entries.push({ id: entry.id, name: entry.name, updatedAt: entry.updatedAt })
      }
    }
    return entries
  }

  private writeIndex(entries: IndexEntry[]): void {
    writeStoredValue(INDEX_KEY, entries)
  }

  private upsertIndex(document: ProjectDocument): void {
    const entries = this.readIndex().filter((entry) => entry.id !== document.id)
    entries.push({ id: document.id, name: document.name, updatedAt: document.updatedAt })
    entries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    this.writeIndex(entries)
  }

  private readDocument(id: string, index?: IndexEntry[]): ProjectDocument | null {
    const raw = readStoredValue<unknown>(projectKey(id))
    if (raw === null) return null
    try {
      const candidate = raw as VersionProbe
      if (
        typeof candidate === 'object' &&
        candidate !== null &&
        candidate.formatVersion !== CURRENT_PROJECT_FORMAT_VERSION
      ) {
        const entry = (index ?? this.readIndex()).find((item) => item.id === id)
        const now = new Date().toISOString()
        const migrated = migrateProjectDocument(raw, {
          id,
          name: entry?.name ?? '未命名项目',
          createdAt: now,
          updatedAt: entry?.updatedAt ?? now,
        })
        writeStoredValue(projectKey(id), JSON.parse(serializeProjectDocument(migrated)))
        this.upsertIndex(migrated)
        return migrated
      }
      return parseProjectDocument(raw)
    } catch {
      return null
    }
  }

  async list(): Promise<PlatformResult<ProjectSummary[]>> {
    const summaries: ProjectSummary[] = []
    for (const entry of this.readIndex()) {
      const document = this.readDocument(entry.id)
      if (document === null) continue
      summaries.push(summarize(document))
    }
    summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    return ok(summaries)
  }

  async create(input: ProjectCreateInput): Promise<PlatformResult<ProjectDocument>> {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (name.length === 0 || name.length > MAX_PROJECT_NAME) {
      return fail('INVALID_INPUT', `项目名称需为 1–${MAX_PROJECT_NAME} 个字符。`)
    }
    if (!isTravelerCount(input.travelerCount)) {
      return fail('INVALID_INPUT', '无法使用当前人数创建项目，请选择其他人数。')
    }
    const layout = defaultLayout(input.travelerCount)
    if (layout === null) return fail('INVALID_INPUT', '无法创建项目，请重试。')
    const travelers: Traveler[] = []
    for (let index = 0; index < input.travelerCount; index += 1) {
      travelers.push({
        id: randomHex(12),
        name: `旅行者 ${index + 1}`,
        card: null,
        picks: Object.fromEntries(ELEMENTS.map((element) => [element, ''])) as Traveler['picks'],
      })
    }
    const now = new Date().toISOString()
    const content: Project = {
      travelers,
      order: {},
      elementOrder: [...ELEMENTS],
      layout,
      gap: DEFAULT_GAP,
      bgm: null,
      bgmGainDb: DEFAULT_BGM_GAIN_DB,
      progressBarPlacement: DEFAULT_PROGRESS_BAR_PLACEMENT,
    }
    let id = randomHex(12)
    while (this.readIndex().some((entry) => entry.id === id)) id = randomHex(12)
    try {
      const document = parseProjectDocument({
        formatVersion: CURRENT_PROJECT_FORMAT_VERSION,
        id,
        name,
        createdAt: now,
        updatedAt: now,
        content,
        exportSettings: DEFAULT_EXPORT_SETTINGS,
        extensions: {},
      })
      writeStoredValue(projectKey(id), JSON.parse(serializeProjectDocument(document)))
      this.upsertIndex(document)
      return ok(document)
    } catch (error) {
      return fail(
        'INVALID_INPUT',
        '项目暂时无法创建，请重新打开应用后再试。',
        describeProjectFormatError(error),
      )
    }
  }

  async read(id: string): Promise<PlatformResult<ProjectDocument>> {
    if (!ID_PATTERN.test(id)) return fail('NOT_FOUND', '项目不存在。')
    const index = this.readIndex()
    if (!index.some((entry) => entry.id === id)) return fail('NOT_FOUND', '项目不存在。')
    const document = this.readDocument(id, index)
    if (document === null) {
      return fail('IO_FAILED', '项目暂时无法打开，请重新打开应用后再试。')
    }
    return ok(document)
  }

  async save(document: ProjectDocument): Promise<PlatformResult<ProjectDocument>> {
    try {
      const parsed = parseProjectDocument(document)
      if (!ID_PATTERN.test(parsed.id)) {
        return fail('INVALID_INPUT', '项目暂时无法保存，请重新打开应用后再试。')
      }
      writeStoredValue(projectKey(parsed.id), JSON.parse(serializeProjectDocument(parsed)))
      this.upsertIndex(parsed)
      return ok(parsed)
    } catch (error) {
      return fail(
        'INVALID_INPUT',
        '项目暂时无法保存，请重新打开应用后再试。',
        describeProjectFormatError(error),
      )
    }
  }

  async rename(id: string, name: string): Promise<PlatformResult<ProjectSummary>> {
    const trimmed = typeof name === 'string' ? name.trim() : ''
    if (trimmed.length === 0 || trimmed.length > MAX_PROJECT_NAME) {
      return fail('INVALID_INPUT', `项目名称需为 1–${MAX_PROJECT_NAME} 个字符。`)
    }
    const current = await this.read(id)
    if (!current.ok) return current
    const updated: ProjectDocument = {
      ...current.value,
      name: trimmed,
      updatedAt: new Date().toISOString(),
    }
    const saved = await this.save(updated)
    if (!saved.ok) return saved
    return ok(summarize(saved.value))
  }

  async delete(id: string): Promise<PlatformResult<null>> {
    if (!ID_PATTERN.test(id)) return fail('NOT_FOUND', '项目不存在。')
    const entries = this.readIndex()
    if (!entries.some((entry) => entry.id === id)) return fail('NOT_FOUND', '项目不存在。')
    removeStoredValue(projectKey(id))
    this.writeIndex(entries.filter((entry) => entry.id !== id))
    return ok(null)
  }
}
