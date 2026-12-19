import { net } from 'electron'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isPathInside } from './path-safety'

interface LocalPathTarget {
  path: string
  containmentRoot: string
  containmentAnchor?: string
  containmentAnchorSuffix?: string
  noStore?: boolean
}

/** undefined 表示根目录未配置，null 表示请求路径非法。 */
export type LocalPathResolution = LocalPathTarget | null | undefined
type LocalPathResolver = (relativePath: string) => LocalPathResolution
type NoStorePredicate = (relativePath: string) => boolean

function toRelativePath(requestUrl: string): string | null {
  try {
    const url = new URL(requestUrl)
    if (url.hostname !== 'local') return null
    const decoded = decodeURIComponent(url.pathname)
    const relativePath = decoded.startsWith('/') ? decoded.slice(1) : decoded
    return relativePath === '' ? null : relativePath
  } catch {
    return null
  }
}

export function createLocalProtocolHandler(
  resolvePath: LocalPathResolver,
  noStoreForPath: NoStorePredicate = () => false,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const relativePath = toRelativePath(request.url)
    if (relativePath === null) return new Response(null, { status: 404 })

    const pathNoStore = noStoreForPath(relativePath)
    const rejection = (status: 403 | 404): Response =>
      new Response(null, {
        status,
        headers: pathNoStore ? { 'Cache-Control': 'no-store' } : undefined,
      })
    const target = resolvePath(relativePath)
    if (target === null) return rejection(403)
    if (target === undefined) return rejection(404)
    const noStore = pathNoStore || target.noStore === true
    const missing = (): Response =>
      new Response(null, {
        status: 404,
        headers: noStore ? { 'Cache-Control': 'no-store' } : undefined,
      })
    const forbidden = (): Response =>
      new Response(null, {
        status: 403,
        headers: noStore ? { 'Cache-Control': 'no-store' } : undefined,
      })

    try {
      if (!(await stat(target.path)).isFile()) return missing()
      const canonicalPath = await realpath(target.path)
      const anchor = target.containmentAnchor
      const canonicalRoot =
        anchor === undefined
          ? await realpath(resolve(target.containmentRoot))
          : resolve(await realpath(resolve(anchor)), target.containmentAnchorSuffix ?? '')
      if (!isPathInside(canonicalPath, canonicalRoot)) {
        return forbidden()
      }
      const response = await net.fetch(pathToFileURL(canonicalPath).toString())
      if (!noStore) return response
      const headers = new Headers(response.headers)
      headers.set('Cache-Control', 'no-store')
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      })
    } catch {
      return missing()
    }
  }
}
