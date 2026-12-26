import { app, dialog } from 'electron'
import { randomBytes } from 'node:crypto'
import { open, rename, rm, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { isRealPathInside } from '../infra/path-safety'

const EXPORT_SAVE_ERROR = '导出文件未能完整保存，请重试。'

interface Session {
  targetPath: string
  partPath: string
  handle: FileHandle
  endPosition: number
}

export interface PositionalFileHandle {
  write(
    data: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ bytesWritten: number }>
}

// Windows 可能短写，必须循环到目标长度。
export async function writeChunk(
  handle: PositionalFileHandle,
  data: Uint8Array,
  position: number,
): Promise<void> {
  let written = 0
  while (written < data.byteLength) {
    const result = await handle.write(data, written, data.byteLength - written, position + written)
    if (result.bytesWritten === 0) throw new Error('导出文件未能完整保存，请重试。')
    written += result.bytesWritten
  }
}

async function assertOutside(
  targetPath: string,
  directory: string,
  message: string,
): Promise<void> {
  let parentInside: boolean
  let targetInside: boolean
  try {
    parentInside = await isRealPathInside(dirname(targetPath), directory)
    targetInside = await isRealPathInside(targetPath, directory)
  } catch (cause) {
    throw new Error('无法打开这个保存位置，请换一个文件夹后重试。', { cause })
  }
  if (parentInside || targetInside) throw new Error(message)
}

export interface ExportWriter {
  begin(
    getMaterialRoot: () => string | null,
    getDefaultDir: () => string | null,
    getProjectRoot: () => string,
  ): Promise<string | null>
  append(data: Uint8Array, position: number): Promise<void>
  end(): Promise<void>
  cancel(): Promise<void>
}

export function createExportWriter(): ExportWriter {
  let session: Session | null = null
  let beginning = false

  const closeAndRemovePart = async (): Promise<void> => {
    if (session === null) return
    const { partPath, handle } = session
    session = null
    await handle.close().catch(() => undefined)
    await rm(partPath, { force: true }).catch(() => undefined)
  }

  return {
    async begin(getMaterialRoot, getDefaultDir, getProjectRoot) {
      if (session !== null || beginning) throw new Error('已有导出正在进行，请稍后再试。')
      beginning = true
      try {
        const fileName = `teyvat-reel-${new Date().toISOString().slice(0, 10)}.mp4`
        const defaultDir = getDefaultDir()
        const result = await dialog.showSaveDialog({
          title: '导出 MP4',
          defaultPath: defaultDir === null ? fileName : join(defaultDir, fileName),
          filters: [{ name: 'MP4', extensions: ['mp4'] }],
          properties: ['createDirectory', 'showOverwriteConfirmation'],
        })
        if (result.canceled || !result.filePath) return null

        const targetPath = resolve(result.filePath)
        const materialRoot = getMaterialRoot()
        if (materialRoot !== null) {
          await assertOutside(targetPath, materialRoot, '不能把导出文件保存到素材包文件夹。')
        }
        await assertOutside(
          targetPath,
          app.getPath('userData'),
          '不能把导出文件保存到应用自己的文件夹。',
        )
        await assertOutside(targetPath, getProjectRoot(), '不能把导出文件保存到项目保存位置。')

        const partPath = join(
          dirname(targetPath),
          `.${basename(targetPath)}.${randomBytes(6).toString('hex')}.part`,
        )
        let handle: FileHandle
        try {
          handle = await open(partPath, 'wx')
        } catch (cause) {
          throw new Error('无法在这个文件夹中保存导出文件，请换一个文件夹后重试。', {
            cause,
          })
        }
        session = { targetPath, partPath, handle, endPosition: 0 }
        return targetPath
      } finally {
        beginning = false
      }
    },

    async append(data, position) {
      if (session === null) throw new Error('当前没有正在进行的导出。')
      await writeChunk(session.handle, data, position)
      session.endPosition = Math.max(session.endPosition, position + data.byteLength)
    },

    async end() {
      if (session === null) throw new Error('当前没有正在进行的导出。')
      const current = session
      session = null
      try {
        const { size } = await current.handle.stat()
        if (size !== current.endPosition) {
          throw new Error(EXPORT_SAVE_ERROR)
        }
        await current.handle.close()
        await rename(current.partPath, current.targetPath)
      } catch (cause) {
        await current.handle.close().catch(() => undefined)
        await rm(current.partPath, { force: true }).catch(() => undefined)
        if (cause instanceof Error && cause.message === EXPORT_SAVE_ERROR) throw cause
        throw new Error(EXPORT_SAVE_ERROR, { cause })
      }
    },

    cancel: closeAndRemovePart,
  }
}
