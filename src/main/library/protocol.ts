import { protocol } from 'electron'
import { join, resolve } from 'node:path'
import { elementOfCharacter } from '../../shared/domain/characters'
import { ASSET_SCHEME } from '../../shared/domain/asset-url'
import {
  CUSTOM_CHARACTER_ID_PATTERN,
  CUSTOM_REVISION_PATTERN,
} from '../../shared/domain/custom-library'
import { isBareFileName } from '../../shared/domain/file-name'
import { isBgmFileName, isElement } from '../../shared/domain/library'
import { ID_PATTERN, isCardFileName } from '../../shared/domain/project'
import { createLocalProtocolHandler, type LocalPathResolution } from '../infra/local-protocol'
import { isPathInside } from '../infra/path-safety'
import { packageBgmRoot, packageClipsRoot, packageElementsRoot, packageVoicesRoot } from './layout'

interface AssetRoots {
  clips: string | null
  voices: string | null
  elements: string | null
  bgm: string | null
  projects: string | null
  customLibrary: string | null
}

export function createAssetRoots(
  materialRoot: string | null,
  projectDataRoot: string | null,
  customLibraryRoot: string | null,
): AssetRoots {
  return {
    clips: materialRoot === null ? null : packageClipsRoot(materialRoot),
    voices: materialRoot === null ? null : packageVoicesRoot(materialRoot),
    elements: materialRoot === null ? null : packageElementsRoot(materialRoot),
    bgm: materialRoot === null ? null : packageBgmRoot(materialRoot),
    projects: projectDataRoot === null ? null : join(resolve(projectDataRoot), 'projects'),
    customLibrary: customLibraryRoot === null ? null : resolve(customLibraryRoot),
  }
}

export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: ASSET_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
      },
    },
  ])
}

function resolveFlatTarget(
  root: string,
  fileName: string,
  validFileName: (name: string) => boolean,
): LocalPathResolution {
  if (!validFileName(fileName)) return null
  const rootPath = resolve(root)
  const absolutePath = resolve(rootPath, fileName)
  return isPathInside(absolutePath, rootPath)
    ? { path: absolutePath, containmentRoot: rootPath }
    : null
}

function resolveCardTarget(projectsRoot: string, segments: string[]): LocalPathResolution {
  if (segments.length !== 2) return null
  const [id, fileName] = segments
  if (id === undefined || fileName === undefined) return null
  if (!ID_PATTERN.test(id) || !isCardFileName(fileName)) return null

  const cardsRoot = resolve(projectsRoot, id, 'cards')
  const absolutePath = resolve(cardsRoot, fileName)
  return isPathInside(absolutePath, cardsRoot)
    ? { path: absolutePath, containmentRoot: cardsRoot }
    : null
}

function resolveCustomTarget(
  libraryRoot: string,
  segments: string[],
  kind: 'clip' | 'voice',
): LocalPathResolution {
  if (segments.length !== 2) return null
  const [id, revision] = segments
  if (id === undefined || revision === undefined) return null
  if (!CUSTOM_CHARACTER_ID_PATTERN.test(id) || !CUSTOM_REVISION_PATTERN.test(revision)) {
    return null
  }

  const rootPath = resolve(libraryRoot)
  const charactersRoot = resolve(rootPath, 'characters')
  const characterRoot = resolve(charactersRoot, id)
  const fileName = kind === 'clip' ? `clip-${revision}.mp4` : `voice-${revision}.mp3`
  const absolutePath = resolve(characterRoot, fileName)
  if (
    !isPathInside(charactersRoot, rootPath) ||
    !isPathInside(characterRoot, charactersRoot) ||
    !isPathInside(absolutePath, characterRoot)
  ) {
    return null
  }
  return {
    path: absolutePath,
    containmentRoot: characterRoot,
    containmentAnchor: rootPath,
    containmentAnchorSuffix: join('characters', id),
    noStore: true,
  }
}

export function resolveAssetTarget(roots: AssetRoots, relativePath: string): LocalPathResolution {
  const [kind, ...segments] = relativePath.split('/')

  if (kind === 'card') {
    if (roots.projects === null || roots.projects.trim() === '') return undefined
    return resolveCardTarget(resolve(roots.projects), segments)
  }

  if (kind === 'custom-clip' || kind === 'custom-voice') {
    if (roots.customLibrary === null || roots.customLibrary.trim() === '') {
      return undefined
    }
    return resolveCustomTarget(
      roots.customLibrary,
      segments,
      kind === 'custom-clip' ? 'clip' : 'voice',
    )
  }

  const fileName = segments[0]
  if (fileName === undefined || segments.length !== 1) return null

  switch (kind) {
    case 'clip': {
      if (roots.clips === null || roots.clips.trim() === '') return undefined
      return resolveFlatTarget(
        roots.clips,
        fileName,
        (name) =>
          isBareFileName(name) &&
          name.length > '.mp4'.length &&
          name.toLowerCase().endsWith('.mp4'),
      )
    }
    case 'element': {
      if (roots.elements === null || roots.elements.trim() === '') return undefined
      return resolveFlatTarget(
        roots.elements,
        fileName,
        (name) => isBareFileName(name) && name.endsWith('.mp4') && isElement(name.slice(0, -4)),
      )
    }
    case 'voice': {
      if (roots.voices === null || roots.voices.trim() === '') return undefined
      return resolveFlatTarget(
        roots.voices,
        fileName,
        (name) =>
          isBareFileName(name) &&
          name.length > '.mp3'.length &&
          name.toLowerCase().endsWith('.mp3') &&
          elementOfCharacter(name.slice(0, -4)) !== null,
      )
    }
    case 'bgm': {
      if (roots.bgm === null || roots.bgm.trim() === '') return undefined
      return resolveFlatTarget(roots.bgm, fileName, isBgmFileName)
    }
    default:
      return null
  }
}

export function createAssetProtocolHandler(
  getRoots: () => AssetRoots,
): (request: Request) => Promise<Response> {
  return createLocalProtocolHandler(
    (relativePath) => {
      const roots = getRoots()
      const target = resolveAssetTarget(roots, relativePath)
      if (target === null || target === undefined) return target
      if (relativePath.startsWith('card/') && roots.projects !== null) {
        const projectId = relativePath.split('/')[1]
        if (projectId === undefined) return target
        return {
          ...target,
          containmentAnchor: roots.projects,
          containmentAnchorSuffix: join(projectId, 'cards'),
        }
      }
      return target
    },
    (relativePath) =>
      relativePath === 'custom-clip' ||
      relativePath.startsWith('custom-clip/') ||
      relativePath === 'custom-voice' ||
      relativePath.startsWith('custom-voice/'),
  )
}

export function registerAssetProtocol(getRoots: () => AssetRoots): void {
  protocol.handle(ASSET_SCHEME, createAssetProtocolHandler(getRoots))
}
