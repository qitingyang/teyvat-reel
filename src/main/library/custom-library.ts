import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import {
  CUSTOM_CHARACTER_ID_PATTERN,
  CUSTOM_REVISION_PATTERN,
  customCharacterKey,
  customCharacterNameKey,
  customLibraryManifestSchema,
  emptyCustomLibraryManifest,
  isBuiltinCharacterName,
  normalizeCustomCharacterName,
  validateCustomCharacterName,
  type CustomCharacterRecord,
  type CustomCharacterView,
  type CustomLibraryManifest,
  type CustomLibrarySnapshot,
} from '../../shared/domain/custom-library'
import {
  isCharacterElement,
  type CharacterElement,
  type ScanError,
} from '../../shared/domain/library'
import { isPathInside } from '../infra/path-safety'
import { createSerialQueue } from '../infra/serial-queue'
import { MediaProbeError, probeCustomClip, probeCustomVoice } from './media-probe'

const CUSTOM_LIBRARY_DIRECTORY = 'custom-library'
const CHARACTERS_DIRECTORY = 'characters'
const STAGING_DIRECTORY = '.staging'
const MANIFEST_FILE = 'manifest.json'
const STORAGE_PREPARE_ERROR = '无法保存自定义角色，请检查剩余空间或文件夹权限后重试。'

type MediaKind = 'clip' | 'voice'

interface LibraryPaths {
  root: string
  charactersRoot: string
  stagingRoot: string
  manifestPath: string
}

type ManifestRead =
  | { status: 'ready'; manifest: CustomLibraryManifest }
  | { status: 'corrupt' | 'error'; errors: ScanError[] }

export interface CustomLibrary {
  readonly root: string
  initialize(): Promise<void>
  scan(referenceCounts?: ReadonlyMap<string, number>): Promise<CustomLibrarySnapshot>
  validateNewCharacter(name: string, element: CharacterElement): Promise<void>
  validateCharacterMutation(id: string): Promise<void>
  create(input: {
    name: string
    element: CharacterElement
    clipSourcePath: string
    voiceSourcePath: string
  }): Promise<void>
  update(id: string, name: string, element: CharacterElement): Promise<void>
  replaceClip(id: string, sourcePath: string): Promise<void>
  replaceVoice(id: string, sourcePath: string): Promise<void>
  remove(id: string): Promise<void>
}

function createLibraryPaths(userData: string): LibraryPaths {
  const root = join(resolve(userData), CUSTOM_LIBRARY_DIRECTORY)
  return {
    root,
    charactersRoot: join(root, CHARACTERS_DIRECTORY),
    stagingRoot: join(root, STAGING_DIRECTORY),
    manifestPath: join(root, MANIFEST_FILE),
  }
}

type DirectoryState = 'ok' | 'missing' | 'invalid'

async function directoryState(path: string, allowSymlink: boolean): Promise<DirectoryState> {
  try {
    const info = await (allowSymlink ? stat(path) : lstat(path))
    return info.isDirectory() && (allowSymlink || !info.isSymbolicLink()) ? 'ok' : 'invalid'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'
  }
}

async function ensureRootDirectory(paths: LibraryPaths): Promise<void> {
  const current = await directoryState(paths.root, true)
  if (current === 'invalid') throw new Error(STORAGE_PREPARE_ERROR)
  if (current === 'ok') return
  try {
    await mkdir(paths.root, { recursive: true })
  } catch {
    throw new Error(STORAGE_PREPARE_ERROR)
  }
  if ((await directoryState(paths.root, true)) !== 'ok') {
    throw new Error(STORAGE_PREPARE_ERROR)
  }
}

async function ensureChildDirectory(path: string, message: string): Promise<void> {
  const current = await directoryState(path, false)
  if (current === 'invalid') throw new Error(message)
  if (current === 'ok') return
  try {
    await mkdir(path)
  } catch {
    throw new Error(message)
  }
  if ((await directoryState(path, false)) !== 'ok') throw new Error(message)
}

function characterDir(paths: LibraryPaths, id: string): string {
  return join(paths.charactersRoot, id)
}

function clipPath(paths: LibraryPaths, id: string, revision: string): string {
  return join(characterDir(paths, id), `clip-${revision}.mp4`)
}

function voicePath(paths: LibraryPaths, id: string, revision: string): string {
  return join(characterDir(paths, id), `voice-${revision}.mp3`)
}

function mediaRevision(fileName: string, kind: MediaKind): string | null {
  const prefix = kind === 'clip' ? 'clip-' : 'voice-'
  const suffix = kind === 'clip' ? '.mp4' : '.mp3'
  if (!fileName.startsWith(prefix) || !fileName.endsWith(suffix)) return null
  const revision = fileName.slice(prefix.length, -suffix.length)
  return CUSTOM_REVISION_PATTERN.test(revision) ? revision : null
}

function isKnownMediaFile(fileName: string): boolean {
  return mediaRevision(fileName, 'clip') !== null || mediaRevision(fileName, 'voice') !== null
}

async function readManifestFile(paths: LibraryPaths): Promise<ManifestRead> {
  try {
    const info = await lstat(paths.manifestPath)
    if (!info.isFile() || info.isSymbolicLink()) {
      return {
        status: 'error',
        errors: [{ path: '自定义角色', message: '无法加载自定义角色，请到自定义角色管理中查看。' }],
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { status: 'ready', manifest: emptyCustomLibraryManifest() }
    }
    return {
      status: 'error',
      errors: [{ path: '自定义角色', message: '暂时无法加载自定义角色，请稍后重试。' }],
    }
  }

  let raw: string
  try {
    raw = await readFile(paths.manifestPath, 'utf8')
  } catch {
    return {
      status: 'error',
      errors: [{ path: '自定义角色', message: '暂时无法加载自定义角色，请稍后重试。' }],
    }
  }

  let value: unknown
  try {
    value = JSON.parse(raw) as unknown
  } catch {
    return {
      status: 'corrupt',
      errors: [
        { path: '自定义角色', message: '自定义角色暂时无法使用，请到自定义角色管理中重新添加。' },
      ],
    }
  }

  const parsed = customLibraryManifestSchema.safeParse(value)
  if (!parsed.success) {
    return {
      status: 'corrupt',
      errors: [
        { path: '自定义角色', message: '自定义角色暂时无法使用，请到自定义角色管理中检查。' },
      ],
    }
  }
  return { status: 'ready', manifest: parsed.data }
}

function manifestUnavailableError(): Error {
  return new Error('暂时无法使用自定义角色，目前不能新增、修改或删除角色。')
}

function characterNotFoundError(): Error {
  return new Error('找不到这个自定义角色，可能已被删除。')
}

function assertCharacterId(id: string): void {
  if (!CUSTOM_CHARACTER_ID_PATTERN.test(id)) {
    throw new Error('找不到这个自定义角色，请关闭后重新打开。')
  }
}

function normalizeCharacterName(name: string): string {
  const normalized = normalizeCustomCharacterName(name)
  const message = validateCustomCharacterName(normalized)
  if (message !== null) throw new Error(message)
  return normalized
}

function assertValidElement(element: unknown): asserts element is CharacterElement {
  if (typeof element !== 'string' || !isCharacterElement(element)) {
    throw new Error('请重新选择所属元素。')
  }
}

function assertUniqueCharacterName(
  name: string,
  characters: readonly CustomCharacterRecord[],
  exceptId: string | null,
): void {
  const key = customCharacterNameKey(name)
  if (isBuiltinCharacterName(key)) throw new Error('已有同名角色，请换一个名称。')
  if (
    characters.some(
      (character) => character.id !== exceptId && customCharacterNameKey(character.name) === key,
    )
  ) {
    throw new Error('已有同名角色，请换一个名称。')
  }
}

function assertSourceExtension(sourcePath: string, kind: MediaKind): void {
  const expected = kind === 'clip' ? '.mp4' : '.mp3'
  if (extname(sourcePath).toLowerCase() !== expected) {
    throw new Error(kind === 'clip' ? '请选择 MP4 格式的视频片段。' : '请选择 MP3 格式的语音文件。')
  }
}

async function readWritableManifest(paths: LibraryPaths): Promise<CustomLibraryManifest> {
  const state = await readManifestFile(paths)
  if (state.status !== 'ready') throw manifestUnavailableError()
  return state.manifest
}

async function entryExists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw new Error('暂时无法加载自定义角色，请稍后重试。', { cause: error })
  }
}

async function collectExistingRevisions(
  paths: LibraryPaths,
  manifest: CustomLibraryManifest,
): Promise<Set<string>> {
  const revisions = new Set<string>()
  for (const character of manifest.characters) {
    revisions.add(character.clipRevision)
    revisions.add(character.voiceRevision)
  }

  let entries
  try {
    entries = await readdir(paths.charactersRoot, { withFileTypes: true })
  } catch {
    return revisions
  }

  await Promise.all(
    entries.map(async (entry) => {
      if (!entry.isDirectory() || !CUSTOM_CHARACTER_ID_PATTERN.test(entry.name)) return
      const directory = join(paths.charactersRoot, entry.name)
      if ((await directoryState(directory, false)) !== 'ok') return
      let files
      try {
        files = await readdir(directory, { withFileTypes: true })
      } catch {
        return
      }
      for (const file of files) {
        if (!file.isFile()) continue
        const revision = mediaRevision(file.name, 'clip') ?? mediaRevision(file.name, 'voice')
        if (revision !== null) revisions.add(revision)
      }
    }),
  )
  return revisions
}

async function generateUniqueId(
  paths: LibraryPaths,
  manifest: CustomLibraryManifest,
): Promise<string> {
  const taken = new Set([
    ...manifest.characters.map((character) => character.id),
    ...manifest.retiredCharacters.map((character) => character.id),
  ])
  while (true) {
    const id = randomBytes(6).toString('hex')
    if (taken.has(id)) continue
    if (await entryExists(characterDir(paths, id))) continue
    return id
  }
}

async function generateUniqueRevision(
  taken: Set<string>,
  targetPathFor: (revision: string) => string,
): Promise<string> {
  while (true) {
    const revision = randomBytes(6).toString('hex')
    if (taken.has(revision)) continue
    if (await entryExists(targetPathFor(revision))) continue
    return revision
  }
}

async function createStagingDir(paths: LibraryPaths): Promise<string> {
  await ensureRootDirectory(paths)
  await ensureChildDirectory(paths.stagingRoot, STORAGE_PREPARE_ERROR)
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const stagingDir = join(paths.stagingRoot, randomBytes(8).toString('hex'))
    try {
      await mkdir(stagingDir)
      return stagingDir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw new Error(STORAGE_PREPARE_ERROR, { cause: error })
    }
  }
  throw new Error(STORAGE_PREPARE_ERROR)
}

async function copySourceFile(
  sourcePath: string,
  targetPath: string,
  kind: MediaKind,
): Promise<void> {
  try {
    await copyFile(sourcePath, targetPath, constants.COPYFILE_EXCL)
  } catch {
    throw new Error(kind === 'clip' ? '无法打开所选片段，请重试。' : '无法打开所选语音，请重试。')
  }
}

async function probeStagedMedia(filePath: string, kind: MediaKind): Promise<void> {
  try {
    if (kind === 'clip') await probeCustomClip(filePath)
    else await probeCustomVoice(filePath)
  } catch (error) {
    if (error instanceof MediaProbeError) throw error
    throw new MediaProbeError(
      kind === 'clip'
        ? '片段无法打开，可能已损坏，请更换文件后重试。'
        : '语音无法打开，可能已损坏，请更换文件后重试。',
    )
  }
}

async function copyStagedToTarget(
  stagedPath: string,
  targetPath: string,
  kind: MediaKind,
): Promise<void> {
  try {
    await copyFile(stagedPath, targetPath, constants.COPYFILE_EXCL)
  } catch {
    throw new Error(kind === 'clip' ? '无法保存片段文件' : '无法保存语音文件')
  }
}

async function ensureCharacterDir(paths: LibraryPaths, id: string): Promise<boolean> {
  await ensureRootDirectory(paths)
  await ensureChildDirectory(paths.charactersRoot, STORAGE_PREPARE_ERROR)
  const directory = characterDir(paths, id)
  try {
    const info = await lstat(directory)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new Error(STORAGE_PREPARE_ERROR)
    }
    return false
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      throw new Error(STORAGE_PREPARE_ERROR, { cause: error })
    }
  }

  try {
    await mkdir(directory)
    return true
  } catch {
    throw new Error(STORAGE_PREPARE_ERROR)
  }
}

async function writeManifestFile(
  paths: LibraryPaths,
  manifest: CustomLibraryManifest,
): Promise<void> {
  const tempPath = join(paths.stagingRoot, `manifest-${randomBytes(8).toString('hex')}.tmp`)
  try {
    const validated = customLibraryManifestSchema.parse(manifest)
    await ensureRootDirectory(paths)
    await ensureChildDirectory(paths.stagingRoot, STORAGE_PREPARE_ERROR)
    await writeFile(tempPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
    await rename(tempPath, paths.manifestPath)
  } catch {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw new Error('无法保存自定义角色，请重试。')
  }
}

async function inspectMedia(
  canonicalCharactersRoot: string | null,
  charactersRootError: string | null,
  id: string,
  filePath: string,
  kind: MediaKind,
): Promise<{ duration: number | null; error: string | null }> {
  const label = kind === 'clip' ? '片段' : '语音'
  if (charactersRootError !== null) {
    return { duration: null, error: charactersRootError }
  }
  if (canonicalCharactersRoot === null) {
    return { duration: null, error: `${label}不可用，请替换素材。` }
  }

  try {
    const info = await stat(filePath)
    if (!info.isFile()) return { duration: null, error: `${label}不可用，请替换素材。` }
    const canonicalPath = await realpath(filePath)
    if (!isPathInside(canonicalPath, join(canonicalCharactersRoot, id))) {
      return { duration: null, error: `${label}无法使用，请替换素材后重试。` }
    }
    const duration =
      kind === 'clip' ? await probeCustomClip(canonicalPath) : await probeCustomVoice(canonicalPath)
    return { duration, error: null }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { duration: null, error: `${label}不可用，请替换素材。` }
    }
    if (error instanceof MediaProbeError) {
      return { duration: null, error: error.message }
    }
    return { duration: null, error: `${label}无法打开，可能已损坏，请替换素材。` }
  }
}

async function scanCustomLibrary(
  paths: LibraryPaths,
  manifest: CustomLibraryManifest,
  referenceCounts?: ReadonlyMap<string, number>,
): Promise<CustomLibrarySnapshot> {
  let canonicalCharactersRoot: string | null = null
  let charactersRootError: string | null = null
  const rootState = await directoryState(paths.root, true)
  if (rootState === 'invalid') {
    charactersRootError = '暂时无法打开，请稍后重试。'
  } else {
    const charactersState =
      rootState === 'ok' ? await directoryState(paths.charactersRoot, false) : 'missing'
    if (charactersState === 'invalid') {
      charactersRootError = '暂时无法打开，请稍后重试。'
    } else if (charactersState === 'ok') {
      try {
        canonicalCharactersRoot = await realpath(paths.charactersRoot)
      } catch {
        charactersRootError = '暂时无法打开，请稍后重试。'
      }
    }
  }

  const characters = await Promise.all(
    manifest.characters.map(async (character): Promise<CustomCharacterView> => {
      const [clip, voice] = await Promise.all([
        inspectMedia(
          canonicalCharactersRoot,
          charactersRootError,
          character.id,
          clipPath(paths, character.id, character.clipRevision),
          'clip',
        ),
        inspectMedia(
          canonicalCharactersRoot,
          charactersRootError,
          character.id,
          voicePath(paths, character.id, character.voiceRevision),
          'voice',
        ),
      ])
      const rawCount = referenceCounts?.get(character.id) ?? 0
      return {
        ...character,
        key: customCharacterKey(character.id),
        clipDuration: clip.duration,
        voiceDuration: voice.duration,
        clipError: clip.error,
        voiceError: voice.error,
        available:
          clip.error === null &&
          voice.error === null &&
          clip.duration !== null &&
          voice.duration !== null,
        referenceCount: Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0,
      }
    }),
  )

  const errors: ScanError[] = []
  if (charactersRootError !== null) {
    errors.push({
      path: rootState === 'invalid' ? '自定义角色' : '角色素材',
      message: charactersRootError,
    })
  }
  for (const character of characters) {
    if (charactersRootError !== null) break
    if (character.clipError !== null) {
      errors.push({ path: `${character.name} · 片段`, message: character.clipError })
    }
    if (character.voiceError !== null) {
      errors.push({ path: `${character.name} · 语音`, message: character.voiceError })
    }
  }

  return {
    status: charactersRootError === null ? 'ready' : 'error',
    writable: charactersRootError === null,
    characters,
    retiredCharacters: manifest.retiredCharacters.map((character) => ({ ...character })),
    errors,
  }
}

async function cleanupUnreferencedMedia(
  paths: LibraryPaths,
  manifest: CustomLibraryManifest,
): Promise<void> {
  if ((await directoryState(paths.root, true)) !== 'ok') return

  const referenced = new Set<string>()
  for (const character of manifest.characters) {
    referenced.add(`${character.id}/clip-${character.clipRevision}.mp4`)
    referenced.add(`${character.id}/voice-${character.voiceRevision}.mp3`)
  }

  if ((await directoryState(paths.stagingRoot, false)) === 'ok') {
    await rm(paths.stagingRoot, { recursive: true, force: true }).catch(() => undefined)
  }

  if ((await directoryState(paths.charactersRoot, false)) !== 'ok') return

  let entries
  try {
    entries = await readdir(paths.charactersRoot, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !CUSTOM_CHARACTER_ID_PATTERN.test(entry.name)) continue
    const directory = join(paths.charactersRoot, entry.name)
    if ((await directoryState(directory, false)) !== 'ok') continue
    let files
    try {
      files = await readdir(directory, { withFileTypes: true })
    } catch {
      continue
    }
    for (const file of files) {
      if (!isKnownMediaFile(file.name)) continue
      if (referenced.has(`${entry.name}/${file.name}`)) continue
      const filePath = join(directory, file.name)
      try {
        const info = await lstat(filePath)
        if (!info.isFile() || info.isSymbolicLink()) continue
        await rm(filePath, { force: true })
      } catch {
        continue
      }
    }
  }
}

export function createCustomLibrary(userData: string): CustomLibrary {
  const paths = createLibraryPaths(userData)
  const enqueue = createSerialQueue()

  async function initialize(): Promise<void> {
    const state = await readManifestFile(paths)
    if (state.status !== 'ready') return
    await cleanupUnreferencedMedia(paths, state.manifest)
  }

  async function scan(
    referenceCounts?: ReadonlyMap<string, number>,
  ): Promise<CustomLibrarySnapshot> {
    const state = await readManifestFile(paths)
    if (state.status !== 'ready') {
      return {
        status: state.status,
        writable: false,
        characters: [],
        retiredCharacters: [],
        errors: state.errors,
      }
    }
    return scanCustomLibrary(paths, state.manifest, referenceCounts)
  }

  async function validateNewCharacter(name: string, element: CharacterElement): Promise<void> {
    const normalized = normalizeCharacterName(name)
    assertValidElement(element)
    const manifest = await readWritableManifest(paths)
    assertUniqueCharacterName(normalized, manifest.characters, null)
  }

  async function validateCharacterMutation(id: string): Promise<void> {
    assertCharacterId(id)
    const manifest = await readWritableManifest(paths)
    if (!manifest.characters.some((character) => character.id === id)) {
      throw characterNotFoundError()
    }
  }

  async function create(input: {
    name: string
    element: CharacterElement
    clipSourcePath: string
    voiceSourcePath: string
  }): Promise<void> {
    const normalized = normalizeCharacterName(input.name)
    const element = input.element
    assertValidElement(element)
    assertSourceExtension(input.clipSourcePath, 'clip')
    assertSourceExtension(input.voiceSourcePath, 'voice')
    const manifest = await readWritableManifest(paths)
    assertUniqueCharacterName(normalized, manifest.characters, null)

    const id = await generateUniqueId(paths, manifest)
    const revisions = await collectExistingRevisions(paths, manifest)
    const clipRevision = await generateUniqueRevision(revisions, (revision) =>
      clipPath(paths, id, revision),
    )
    revisions.add(clipRevision)
    const voiceRevision = await generateUniqueRevision(revisions, (revision) =>
      voicePath(paths, id, revision),
    )

    let stagingDir: string | null = null
    let createdDir = false
    let committed = false
    const createdTargets: string[] = []

    try {
      stagingDir = await createStagingDir(paths)
      const stagedClip = join(stagingDir, 'clip.mp4')
      await copySourceFile(input.clipSourcePath, stagedClip, 'clip')
      await probeStagedMedia(stagedClip, 'clip')
      const stagedVoice = join(stagingDir, 'voice.mp3')
      await copySourceFile(input.voiceSourcePath, stagedVoice, 'voice')
      await probeStagedMedia(stagedVoice, 'voice')

      createdDir = await ensureCharacterDir(paths, id)
      const clipTarget = clipPath(paths, id, clipRevision)
      await copyStagedToTarget(stagedClip, clipTarget, 'clip')
      createdTargets.push(clipTarget)
      const voiceTarget = voicePath(paths, id, voiceRevision)
      await copyStagedToTarget(stagedVoice, voiceTarget, 'voice')
      createdTargets.push(voiceTarget)

      const record: CustomCharacterRecord = {
        id,
        name: normalized,
        element,
        clipRevision,
        voiceRevision,
      }
      await writeManifestFile(paths, {
        ...manifest,
        characters: [...manifest.characters, record],
      })
      committed = true
    } catch (error) {
      if (!committed) {
        for (const target of createdTargets) {
          await rm(target, { force: true }).catch(() => undefined)
        }
        if (createdDir) await rmdir(characterDir(paths, id)).catch(() => undefined)
      }
      throw error
    } finally {
      if (stagingDir !== null) {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  async function update(id: string, name: string, element: CharacterElement): Promise<void> {
    assertCharacterId(id)
    const normalized = normalizeCharacterName(name)
    assertValidElement(element)
    const manifest = await readWritableManifest(paths)
    if (!manifest.characters.some((character) => character.id === id)) {
      throw characterNotFoundError()
    }
    assertUniqueCharacterName(normalized, manifest.characters, id)
    await writeManifestFile(paths, {
      ...manifest,
      characters: manifest.characters.map((character) =>
        character.id === id ? { ...character, name: normalized, element } : character,
      ),
    })
  }

  async function replaceMedia(id: string, sourcePath: string, kind: MediaKind): Promise<void> {
    assertCharacterId(id)
    assertSourceExtension(sourcePath, kind)
    const manifest = await readWritableManifest(paths)
    const character = manifest.characters.find((item) => item.id === id)
    if (character === undefined) throw characterNotFoundError()

    const revisions = await collectExistingRevisions(paths, manifest)
    const revision = await generateUniqueRevision(revisions, (candidate) =>
      kind === 'clip' ? clipPath(paths, id, candidate) : voicePath(paths, id, candidate),
    )

    let stagingDir: string | null = null
    let createdTarget: string | null = null
    let createdDir = false
    let committed = false

    try {
      stagingDir = await createStagingDir(paths)
      const stagedPath = join(stagingDir, kind === 'clip' ? 'clip.mp4' : 'voice.mp3')
      await copySourceFile(sourcePath, stagedPath, kind)
      await probeStagedMedia(stagedPath, kind)
      createdDir = await ensureCharacterDir(paths, id)
      const targetPath =
        kind === 'clip' ? clipPath(paths, id, revision) : voicePath(paths, id, revision)
      await copyStagedToTarget(stagedPath, targetPath, kind)
      createdTarget = targetPath

      const updated =
        kind === 'clip'
          ? { ...character, clipRevision: revision }
          : { ...character, voiceRevision: revision }
      await writeManifestFile(paths, {
        ...manifest,
        characters: manifest.characters.map((item) => (item.id === id ? updated : item)),
      })
      committed = true
    } catch (error) {
      if (!committed) {
        if (createdTarget !== null) {
          await rm(createdTarget, { force: true }).catch(() => undefined)
        }
        if (createdDir) await rmdir(characterDir(paths, id)).catch(() => undefined)
      }
      throw error
    } finally {
      if (stagingDir !== null) {
        await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  async function remove(id: string): Promise<void> {
    assertCharacterId(id)
    const manifest = await readWritableManifest(paths)
    const character = manifest.characters.find((item) => item.id === id)
    if (character === undefined) throw characterNotFoundError()
    await writeManifestFile(paths, {
      ...manifest,
      characters: manifest.characters.filter((item) => item.id !== id),
      retiredCharacters: [
        ...manifest.retiredCharacters,
        { id: character.id, name: character.name },
      ],
    })
  }

  return {
    root: paths.root,
    initialize,
    scan: (referenceCounts) => enqueue(() => scan(referenceCounts)),
    validateNewCharacter: (name, element) => enqueue(() => validateNewCharacter(name, element)),
    validateCharacterMutation: (id) => enqueue(() => validateCharacterMutation(id)),
    create: (input) => enqueue(() => create(input)),
    update: (id, name, element) => enqueue(() => update(id, name, element)),
    replaceClip: (id, sourcePath) => enqueue(() => replaceMedia(id, sourcePath, 'clip')),
    replaceVoice: (id, sourcePath) => enqueue(() => replaceMedia(id, sourcePath, 'voice')),
    remove: (id) => enqueue(() => remove(id)),
  }
}
