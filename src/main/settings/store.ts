import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { access, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { DEFAULT_SETTINGS, settingsSchema, type Settings } from '../../shared/domain/settings'
import { isRealPathInside } from '../infra/path-safety'

interface SettingsStore {
  load(): Promise<{ settings: Settings; error?: string }>
  save(settings: Settings): Promise<void>
}

function normalizePath(path: string, label: string): string {
  if (!isAbsolute(path)) throw new Error(`${label}不正确，请重新选择。`)
  return resolve(path)
}

export function normalizeSettings(settings: Settings): Settings {
  return {
    ...settings,
    materialRoot:
      settings.materialRoot === null ? null : normalizePath(settings.materialRoot, '素材包文件夹'),
    exportDir:
      settings.exportDir === null ? null : normalizePath(settings.exportDir, '默认导出位置'),
    projectDataRoot:
      settings.projectDataRoot === null
        ? null
        : normalizePath(settings.projectDataRoot, '项目保存位置'),
  }
}

function defaultSettings(): Settings {
  return { ...DEFAULT_SETTINGS }
}

async function assertReadableDirectory(path: string, label: string): Promise<void> {
  let info: Stats
  try {
    info = await stat(path)
  } catch {
    throw new Error(`找不到${label}，请重新选择。`)
  }
  if (!info.isDirectory()) throw new Error(`找不到${label}，请重新选择。`)
  try {
    await readdir(path)
  } catch {
    throw new Error(`无法打开${label}，请检查访问权限后重试。`)
  }
}

async function assertWritableDirectory(path: string, label: string): Promise<void> {
  await assertReadableDirectory(path, label)
  try {
    await access(path, constants.W_OK)
  } catch {
    throw new Error(`无法保存到${label}，请选择其他文件夹或检查权限。`)
  }
}

export async function validateSettingsPaths(
  settings: Settings,
  appDataRoot: string,
): Promise<void> {
  if (settings.materialRoot !== null) {
    await assertReadableDirectory(settings.materialRoot, '素材包文件夹')
  }
  if (settings.exportDir !== null) {
    await assertWritableDirectory(settings.exportDir, '默认导出位置')
  }
  await assertWritableDirectory(appDataRoot, '应用保存位置')
  const projectRoot = settings.projectDataRoot ?? appDataRoot
  await assertWritableDirectory(projectRoot, '项目保存位置')

  let projectInMaterial = false
  let exportInMaterial = false
  let exportInAppData = false
  let exportInProject = false
  try {
    if (settings.materialRoot !== null) {
      projectInMaterial = await isRealPathInside(projectRoot, settings.materialRoot)
      if (settings.exportDir !== null) {
        exportInMaterial = await isRealPathInside(settings.exportDir, settings.materialRoot)
      }
    }
    if (settings.exportDir !== null) {
      exportInAppData = await isRealPathInside(settings.exportDir, appDataRoot)
      exportInProject = await isRealPathInside(settings.exportDir, projectRoot)
    }
  } catch (cause) {
    throw new Error('无法打开所选文件夹，请检查后重试。', { cause })
  }
  if (projectInMaterial) throw new Error('项目不能保存在素材包文件夹内。')
  if (exportInMaterial) throw new Error('不能把导出文件保存到素材包文件夹内。')
  if (exportInAppData) throw new Error('不能把导出文件保存到应用自己的文件夹内。')
  if (exportInProject) throw new Error('不能把导出文件保存到项目保存位置内。')
}

export function createSettingsStore(baseDir: string): SettingsStore {
  const filePath = join(baseDir, 'settings.json')

  return {
    async load() {
      let raw: string
      try {
        raw = await readFile(filePath, 'utf8')
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') return { settings: defaultSettings() }
        return {
          settings: defaultSettings(),
          error: '无法打开已保存的设置，已恢复默认设置。',
        }
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        return {
          settings: defaultSettings(),
          error: '已保存的设置无法使用，已恢复默认设置。',
        }
      }

      const result = settingsSchema.safeParse(parsed)
      if (!result.success) {
        return {
          settings: defaultSettings(),
          error: '部分设置无法识别，已恢复默认设置。',
        }
      }

      return { settings: normalizeSettings(result.data) }
    },

    async save(settings: Settings) {
      const validated = normalizeSettings(settingsSchema.parse(settings))
      const tempPath = join(baseDir, `.settings.${randomBytes(4).toString('hex')}.tmp`)
      try {
        await writeFile(tempPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
        await rename(tempPath, filePath)
      } catch (error) {
        await rm(tempPath, { force: true }).catch(() => undefined)
        throw new Error('没有保存成功，请检查文件夹权限或磁盘空间后重试。', { cause: error })
      }
    },
  }
}
