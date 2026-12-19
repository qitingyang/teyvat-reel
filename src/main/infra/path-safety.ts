import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export function isPathInside(child: string, parent: string): boolean {
  const diff = relative(resolve(parent), resolve(child))
  return diff === '' || (diff !== '..' && !diff.startsWith(`..${sep}`) && !isAbsolute(diff))
}

async function canonicalTarget(path: string): Promise<string> {
  const absolute = resolve(path)
  try {
    return await realpath(absolute)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const parent = await realpath(dirname(absolute))
    return join(parent, basename(absolute))
  }
}

/** 检查前先解析符号链接；目标不存在时通过其父目录检查。 */
export async function isRealPathInside(child: string, parentDir: string): Promise<boolean> {
  const [canonicalParent, canonicalChild] = await Promise.all([
    realpath(resolve(parentDir)),
    canonicalTarget(child),
  ])
  return isPathInside(canonicalChild, canonicalParent)
}
