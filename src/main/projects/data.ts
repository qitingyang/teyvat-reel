import { randomBytes } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isPathInside } from '../infra/path-safety'
import { createSerialQueue } from '../infra/serial-queue'

const INDEX_FILE = 'projects.json'
const PROJECTS_DIR = 'projects'
const STAGING_DIR = '.project-data-staging'
const STAGING_TOKEN_FILE = '.migration-token'
const PROJECT_MARKER_FILE = '.project-data-migration'

async function hasProjectData(root: string): Promise<boolean> {
  try {
    await stat(join(root, INDEX_FILE))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return true
  }
  try {
    const info = await stat(join(root, PROJECTS_DIR))
    if (!info.isDirectory()) return true
    return (await readdir(join(root, PROJECTS_DIR))).some((name) => name !== PROJECT_MARKER_FILE)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

async function copyIfPresent(source: string, target: string): Promise<void> {
  try {
    await cp(source, target, { recursive: true, errorOnExist: false, force: false })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

async function readMarker(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return null
    throw error
  }
}

async function clearMarker(path: string): Promise<void> {
  await rm(path, { force: true }).catch(() => undefined)
}

async function recoverStaging(root: string): Promise<void> {
  const staging = join(root, STAGING_DIR)
  const markerPath = join(root, PROJECTS_DIR, PROJECT_MARKER_FILE)
  if (!(await pathExists(staging))) {
    await clearMarker(markerPath)
    return
  }

  let removeStaging = false
  try {
    const stagingToken = await readMarker(join(staging, STAGING_TOKEN_FILE))
    const targetMarker = await readMarker(markerPath)
    if (await pathExists(join(root, INDEX_FILE))) {
      await clearMarker(markerPath)
      removeStaging = true
      return
    }
    if (stagingToken === null || targetMarker !== stagingToken) {
      await clearMarker(markerPath)
      removeStaging = true
      return
    }

    const stagedProjects = join(staging, PROJECTS_DIR)
    const stagedIndex = join(staging, INDEX_FILE)
    if (!(await pathExists(stagedProjects)) && (await pathExists(stagedIndex))) {
      await rename(stagedIndex, join(root, INDEX_FILE))
    }
    await clearMarker(markerPath)
    removeStaging = true
  } finally {
    if (removeStaging) await rm(staging, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function prepareProjectDataRootNow(fromRoot: string, toRoot: string): Promise<void> {
  const source = resolve(fromRoot)
  const target = resolve(toRoot)
  if (isPathInside(source, target) && isPathInside(target, source)) return
  await mkdir(target, { recursive: true })
  await recoverStaging(target)
  if (await hasProjectData(target)) return

  const staging = join(target, STAGING_DIR)
  const stagedProjects = join(staging, PROJECTS_DIR)
  const stagedIndex = join(staging, INDEX_FILE)
  const targetProjects = join(target, PROJECTS_DIR)
  const targetIndex = join(target, INDEX_FILE)
  const markerPath = join(targetProjects, PROJECT_MARKER_FILE)
  const token = randomBytes(8).toString('hex')
  let movedProjects = false
  let committed = false

  await mkdir(staging)
  try {
    await writeFile(join(staging, STAGING_TOKEN_FILE), token, 'utf8')
    await copyIfPresent(join(source, PROJECTS_DIR), stagedProjects)
    await copyIfPresent(join(source, INDEX_FILE), stagedIndex)

    if (await pathExists(stagedProjects)) {
      await writeFile(join(stagedProjects, PROJECT_MARKER_FILE), token, 'utf8')
      await rm(targetProjects, { recursive: true, force: true })
      await rename(stagedProjects, targetProjects)
      movedProjects = true
    }
    if (await pathExists(stagedIndex)) {
      await rename(stagedIndex, targetIndex)
    }
    committed = true
  } finally {
    if (committed) {
      if (movedProjects) await clearMarker(markerPath)
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    } else if (!movedProjects) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

const enqueueMigration = createSerialQueue()

/** 目标已有数据时绝不覆盖；复制迁移也不得改动源目录。 */
export function prepareProjectDataRoot(fromRoot: string, toRoot: string): Promise<void> {
  return enqueueMigration(() => prepareProjectDataRootNow(fromRoot, toRoot))
}
