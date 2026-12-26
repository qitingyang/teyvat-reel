import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { z } from 'zod'
import { assertProjectId } from './id'
import { createSerialQueue } from '../infra/serial-queue'
import { DEFAULT_EXPORT_SETTINGS, type ExportSettings } from '../../shared/domain/export-rules'
import {
  DEFAULT_GAP,
  isLayoutAllowed,
  layoutCapacity,
  type GridLayout,
} from '../../shared/domain/layout'
import {
  DEFAULT_BGM_GAIN_DB,
  ID_PATTERN,
  isCardFileName,
  MAX_PROJECT_NAME,
  projectSchema,
  sanitizeOrder,
  type CardImageExtension,
  type Project,
  type ProjectSummary,
} from '../../shared/domain/project'
import { ELEMENTS } from '../../shared/domain/library'
import { DEFAULT_PROGRESS_BAR_PLACEMENT } from '../../shared/domain/progress-bar'
import {
  describeProjectFormatError,
  exportSettingsSchema,
  migrateProjectDocument,
  parseProjectDocument,
  serializeProjectDocument,
  type ProjectDocument,
} from '@teyvat-reel/project-format'

const INDEX_FILE = 'projects.json'
const PROJECT_FILE = 'project.json'
const CARDS_DIR = 'cards'
const MAX_CARD_IMAGE_BYTES = 128 * 1024 * 1024

class ProjectDataError extends Error {}

const indexSchema = z
  .object({
    projects: z
      .array(
        z
          .object({
            id: z.string().regex(ID_PATTERN),
            name: z.string().trim().min(1).max(MAX_PROJECT_NAME),
            updatedAt: z.string().min(1),
          })
          .strict(),
      )
      .refine(
        (projects) => new Set(projects.map((project) => project.id)).size === projects.length,
        '项目 id 不能重复',
      ),
  })
  .strict()

type IndexEntry = z.infer<typeof indexSchema>['projects'][number]

export interface ProjectStore {
  list(): Promise<ProjectSummary[]>
  create(name: string, layout: GridLayout): Promise<ProjectSummary>
  rename(id: string, name: string): Promise<ProjectSummary>
  remove(id: string): Promise<void>
  read(id: string): Promise<Project>
  write(id: string, project: Project): Promise<Project>
  copyCard(id: string, sourcePath: string): Promise<string>
  saveCroppedCard(id: string, extension: CardImageExtension, data: Uint8Array): Promise<string>
  removeUnusedCard(id: string, fileName: string): Promise<void>
  getExportSettings(id: string): Promise<ExportSettings>
  saveExportSettings(id: string, settings: ExportSettings): Promise<ExportSettings>
}

interface ProjectStoreGate {
  readonly store: ProjectStore
  enqueue<T>(task: () => Promise<T>): Promise<T>
}

export function createProjectStoreGate(getStore: () => ProjectStore): ProjectStoreGate {
  const enqueue = createSerialQueue()
  const store: ProjectStore = {
    list: () => enqueue(() => getStore().list()),
    create: (name, layout) => enqueue(() => getStore().create(name, layout)),
    rename: (id, name) => enqueue(() => getStore().rename(id, name)),
    remove: (id) => enqueue(() => getStore().remove(id)),
    read: (id) => enqueue(() => getStore().read(id)),
    write: (id, project) => enqueue(() => getStore().write(id, project)),
    copyCard: (id, sourcePath) => enqueue(() => getStore().copyCard(id, sourcePath)),
    saveCroppedCard: (id, extension, data) =>
      enqueue(() => getStore().saveCroppedCard(id, extension, data)),
    removeUnusedCard: (id, fileName) => enqueue(() => getStore().removeUnusedCard(id, fileName)),
    getExportSettings: (id) => enqueue(() => getStore().getExportSettings(id)),
    saveExportSettings: (id, settings) =>
      enqueue(() => getStore().saveExportSettings(id, settings)),
  }
  return { store, enqueue }
}

function newId(): string {
  return randomBytes(6).toString('hex')
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await writeTextAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

async function writeTextAtomic(filePath: string, text: string): Promise<void> {
  const tempPath = `${filePath}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(tempPath, text, 'utf8')
    await rename(tempPath, filePath)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw new Error('项目没有保存成功，请检查剩余空间或文件夹权限后重试。', { cause: error })
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, 'utf8')) as unknown
}

function uniqueName(base: string, taken: Set<string>): string {
  const safe = base.trim().slice(0, MAX_PROJECT_NAME) || '未命名项目'
  if (!taken.has(safe)) return safe
  let index = 2
  while (true) {
    const suffix = ` (${index})`
    const candidate = `${safe.slice(0, MAX_PROJECT_NAME - suffix.length).trimEnd()}${suffix}`
    if (!taken.has(candidate)) return candidate
    index += 1
  }
}

function uniqueCardName(fileName: string, taken: Set<string>): string {
  if (!taken.has(fileName.toLowerCase())) return fileName
  const extension = extname(fileName)
  const stem = fileName.slice(0, fileName.length - extension.length)
  let index = 2
  while (true) {
    const candidate = `${stem} (${index})${extension}`
    if (!taken.has(candidate.toLowerCase())) return candidate
    index += 1
  }
}

function hasImageSignature(data: Uint8Array, extension: CardImageExtension): boolean {
  if (extension === '.png') {
    return (
      data.length >= 8 &&
      data[0] === 0x89 &&
      data[1] === 0x50 &&
      data[2] === 0x4e &&
      data[3] === 0x47 &&
      data[4] === 0x0d &&
      data[5] === 0x0a &&
      data[6] === 0x1a &&
      data[7] === 0x0a
    )
  }
  if (extension === '.jpg' || extension === '.jpeg') {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
  }
  return (
    data.length >= 12 &&
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x42 &&
    data[11] === 0x50
  )
}

function summaryOf(
  entry: IndexEntry,
  counts: { travelerCount: number; capacity: number; error: string | null },
): ProjectSummary {
  return { id: entry.id, name: entry.name, updatedAt: entry.updatedAt, ...counts }
}

export function createProjectStore(baseDir: string): ProjectStore {
  const indexPath = join(baseDir, INDEX_FILE)
  const projectsRoot = join(baseDir, 'projects')

  const projectDir = (id: string): string => join(projectsRoot, id)
  const projectPath = (id: string): string => join(projectDir(id), PROJECT_FILE)
  const cardsDir = (id: string): string => join(projectDir(id), CARDS_DIR)

  async function readIndex(): Promise<IndexEntry[]> {
    let raw: unknown
    try {
      raw = await readJsonFile(indexPath)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') return []
      if (error instanceof SyntaxError) {
        throw new ProjectDataError('项目列表无法打开，请重新打开应用后再试。', { cause: error })
      }
      throw new Error('无法打开项目列表，请检查文件夹权限后重试。', { cause: error })
    }
    const parsed = indexSchema.safeParse(raw)
    if (!parsed.success) {
      throw new ProjectDataError('项目列表无法打开，请重新打开应用后再试。', {
        cause: parsed.error,
      })
    }
    return parsed.data.projects
  }

  async function writeIndex(entries: IndexEntry[]): Promise<void> {
    await writeJsonAtomic(indexPath, indexSchema.parse({ projects: entries }))
  }

  function findEntry(entries: IndexEntry[], id: string): IndexEntry {
    const entry = entries.find((item) => item.id === id)
    if (entry === undefined) throw new Error('找不到这个项目。')
    return entry
  }

  async function readDocument(id: string, entry: IndexEntry): Promise<ProjectDocument> {
    let raw: unknown
    try {
      raw = await readJsonFile(projectPath(id))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new ProjectDataError('找不到项目内容，请检查项目保存位置。', { cause: error })
      }
      if (error instanceof SyntaxError) {
        throw new ProjectDataError('项目无法打开，请重新打开应用后再试。', { cause: error })
      }
      throw new Error('无法打开项目，请检查文件夹权限后重试。', { cause: error })
    }
    try {
      return migrateProjectDocument(raw, {
        id,
        name: entry.name,
        createdAt: entry.updatedAt,
        updatedAt: entry.updatedAt,
      })
    } catch (error) {
      throw new ProjectDataError(describeProjectFormatError(error), { cause: error })
    }
  }

  async function readProjectFile(id: string, knownEntry?: IndexEntry): Promise<Project> {
    const entry = knownEntry ?? findEntry(await readIndex(), id)
    return sanitizeOrder((await readDocument(id, entry)).content)
  }

  function validateContent(project: Project): Project {
    const parsed = projectSchema.safeParse(project)
    if (!parsed.success) {
      throw new ProjectDataError('项目内容无法保存，请检查填写内容后重试。', {
        cause: parsed.error,
      })
    }
    return sanitizeOrder(parsed.data)
  }

  async function writeDocumentFile(document: ProjectDocument): Promise<ProjectDocument> {
    const validated = parseProjectDocument(document)
    await writeTextAtomic(projectPath(validated.id), serializeProjectDocument(validated))
    return validated
  }

  function missingContent(error: unknown): boolean {
    return (
      error instanceof ProjectDataError &&
      (error.cause as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
    )
  }

  async function readCounts(
    entry: IndexEntry,
  ): Promise<{ travelerCount: number; capacity: number; error: string | null }> {
    try {
      const project = await readProjectFile(entry.id, entry)
      return {
        travelerCount: project.travelers.length,
        capacity: layoutCapacity(project.layout),
        error: null,
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      let message = '项目无法打开'
      if (code === 'ENOENT') message = '找不到项目内容'
      else if (error instanceof ProjectDataError) {
        message = error.message
      }
      return { travelerCount: 0, capacity: 0, error: message }
    }
  }

  const enqueue = createSerialQueue()

  const store: ProjectStore = {
    async list() {
      const entries = await readIndex()
      const summaries = await Promise.all(
        entries.map(async (entry) => summaryOf(entry, await readCounts(entry))),
      )
      return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },

    async create(name, layout) {
      const trimmed = name.trim()
      if (trimmed.length === 0 || trimmed.length > MAX_PROJECT_NAME) {
        throw new Error(`项目名须为 1–${MAX_PROJECT_NAME} 个字符`)
      }
      if (!isLayoutAllowed(layout)) throw new Error('当前人数不支持所选排列方式，请重新选择。')
      const entries = await readIndex()
      await mkdir(projectsRoot, { recursive: true })
      let id: string
      while (true) {
        id = newId()
        if (entries.some((item) => item.id === id)) continue
        try {
          await mkdir(projectDir(id))
          break
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
      const entry: IndexEntry = {
        id,
        name: uniqueName(trimmed, new Set(entries.map((item) => item.name))),
        updatedAt: new Date().toISOString(),
      }
      try {
        await mkdir(cardsDir(id))
        const content = validateContent({
          travelers: [],
          order: {},
          elementOrder: [...ELEMENTS],
          layout,
          gap: DEFAULT_GAP,
          bgm: null,
          bgmGainDb: DEFAULT_BGM_GAIN_DB,
          progressBarPlacement: DEFAULT_PROGRESS_BAR_PLACEMENT,
        })
        await writeDocumentFile(
          parseProjectDocument({
            formatVersion: 2,
            id,
            name: entry.name,
            createdAt: entry.updatedAt,
            updatedAt: entry.updatedAt,
            content,
            exportSettings: DEFAULT_EXPORT_SETTINGS,
            extensions: {},
          }),
        )
        await writeIndex([...entries, entry])
      } catch (error) {
        await rm(projectDir(id), { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
      return summaryOf(entry, {
        travelerCount: 0,
        capacity: layoutCapacity(layout),
        error: null,
      })
    },

    async rename(id, name) {
      assertProjectId(id)
      const trimmed = name.trim()
      if (trimmed.length === 0 || trimmed.length > MAX_PROJECT_NAME) {
        throw new Error(`项目名须为 1–${MAX_PROJECT_NAME} 个字符`)
      }
      const entries = await readIndex()
      const entry = findEntry(entries, id)
      let document: ProjectDocument | null = null
      try {
        document = await readDocument(id, entry)
      } catch (error) {
        if (!missingContent(error)) throw error
      }
      const updatedAt = new Date().toISOString()
      entry.name = trimmed
      entry.updatedAt = updatedAt
      if (document !== null) {
        await writeDocumentFile(parseProjectDocument({ ...document, name: trimmed, updatedAt }))
      }
      await writeIndex(entries)
      return summaryOf(entry, await readCounts(entry))
    },

    async remove(id) {
      assertProjectId(id)
      const entries = await readIndex()
      if (!entries.some((item) => item.id === id)) throw new Error('找不到这个项目。')
      const dir = projectDir(id)
      const backup = join(projectsRoot, `.deleting-${id}-${randomBytes(4).toString('hex')}`)
      let moved = false
      try {
        await rename(dir, backup)
        moved = true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      try {
        await writeIndex(entries.filter((item) => item.id !== id))
      } catch (error) {
        if (moved) {
          try {
            await rename(backup, dir)
          } catch (rollbackError) {
            throw new AggregateError(
              [error, rollbackError],
              '删除项目失败，项目内容可能未能恢复。',
              {
                cause: rollbackError,
              },
            )
          }
        }
        throw error
      }
      if (moved) await rm(backup, { recursive: true, force: true }).catch(() => undefined)
    },

    async read(id) {
      assertProjectId(id)
      return readProjectFile(id, findEntry(await readIndex(), id))
    },

    async write(id, project) {
      assertProjectId(id)
      const entries = await readIndex()
      const entry = findEntry(entries, id)
      let current: ProjectDocument | null = null
      try {
        current = await readDocument(id, entry)
      } catch (error) {
        if (!missingContent(error)) throw error
      }
      const saved = validateContent(project)
      const updatedAt = new Date().toISOString()
      const document = parseProjectDocument({
        formatVersion: 2,
        id,
        name: entry.name,
        createdAt: current?.createdAt ?? updatedAt,
        updatedAt,
        content: saved,
        exportSettings: current?.exportSettings ?? DEFAULT_EXPORT_SETTINGS,
        extensions: current?.extensions ?? {},
      })
      await writeDocumentFile(document)
      entry.updatedAt = updatedAt
      await writeIndex(entries)
      return saved
    },

    async copyCard(id, sourcePath) {
      assertProjectId(id)
      const entries = await readIndex()
      if (!entries.some((item) => item.id === id)) throw new Error('找不到这个项目。')
      const sourceName = basename(sourcePath)
      if (!isCardFileName(sourceName)) throw new Error('名片只支持 PNG / JPG / WEBP')
      const taken = new Set((await listFiles(cardsDir(id))).map((name) => name.toLowerCase()))
      let fileName = uniqueCardName(sourceName, taken)
      while (true) {
        try {
          await copyFile(sourcePath, join(cardsDir(id), fileName), constants.COPYFILE_EXCL)
          return fileName
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          taken.add(fileName.toLowerCase())
          fileName = uniqueCardName(sourceName, taken)
        }
      }
    },

    async saveCroppedCard(id, extension, data) {
      assertProjectId(id)
      const entries = await readIndex()
      if (!entries.some((item) => item.id === id)) throw new Error('找不到这个项目。')
      if (
        data.byteLength === 0 ||
        data.byteLength > MAX_CARD_IMAGE_BYTES ||
        !hasImageSignature(data, extension)
      ) {
        throw new Error('裁剪后的名片无法保存，请重新裁剪。')
      }
      while (true) {
        const fileName = `cropped-${randomBytes(8).toString('hex')}${extension}`
        const targetPath = join(cardsDir(id), fileName)
        try {
          await writeFile(targetPath, data, { flag: 'wx' })
          return fileName
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
          await rm(targetPath, { force: true }).catch(() => undefined)
          throw new Error('裁剪后的名片没有保存成功，请检查剩余空间或文件夹权限后重试。', {
            cause: error,
          })
        }
      }
    },

    async removeUnusedCard(id, fileName) {
      assertProjectId(id)
      if (!isCardFileName(fileName)) return
      const project = await readProjectFile(id)
      const inUse = project.travelers.some(
        (traveler) => traveler.card === fileName || traveler.cardSource === fileName,
      )
      if (inUse) return
      await rm(join(cardsDir(id), fileName), { force: true })
    },

    async getExportSettings(id) {
      assertProjectId(id)
      const entry = findEntry(await readIndex(), id)
      return (await readDocument(id, entry)).exportSettings
    },

    async saveExportSettings(id, settings) {
      assertProjectId(id)
      const parsed = exportSettingsSchema.safeParse(settings)
      if (!parsed.success) throw new Error('导出设置不正确，请重新选择。')
      const entries = await readIndex()
      const entry = findEntry(entries, id)
      const document = await readDocument(id, entry)
      const updatedAt = new Date().toISOString()
      const saved = await writeDocumentFile(
        parseProjectDocument({ ...document, updatedAt, exportSettings: parsed.data }),
      )
      entry.updatedAt = updatedAt
      await writeIndex(entries)
      return saved.exportSettings
    },
  }

  return {
    list: () => enqueue(() => store.list()),
    create: (name, layout) => enqueue(() => store.create(name, layout)),
    rename: (id, name) => enqueue(() => store.rename(id, name)),
    remove: (id) => enqueue(() => store.remove(id)),
    read: (id) => enqueue(() => store.read(id)),
    write: (id, project) => enqueue(() => store.write(id, project)),
    copyCard: (id, sourcePath) => enqueue(() => store.copyCard(id, sourcePath)),
    saveCroppedCard: (id, extension, data) =>
      enqueue(() => store.saveCroppedCard(id, extension, data)),
    removeUnusedCard: (id, fileName) => enqueue(() => store.removeUnusedCard(id, fileName)),
    getExportSettings: (id) => enqueue(() => store.getExportSettings(id)),
    saveExportSettings: (id, settings) => enqueue(() => store.saveExportSettings(id, settings)),
  }
}

async function listFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return []
    throw error
  }
}
