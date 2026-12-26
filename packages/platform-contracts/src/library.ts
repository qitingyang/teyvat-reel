import type { PlatformResult } from './result'

export const LIBRARY_ITEM_KINDS = ['clip', 'voice', 'bgm', 'element'] as const
export type LibraryItemKind = (typeof LIBRARY_ITEM_KINDS)[number]

/** 平台无关的素材描述；不携带地址、URI、原生对象或本机绝对路径。 */
export interface LibraryAsset {
  /** 两端稳定资产 ID；同一素材文件在两端映射到同一逻辑 ID。 */
  readonly id: string
  readonly kind: LibraryItemKind
  readonly label: string
  /** 元素或自定义分组；无分组时为 null。 */
  readonly group: string | null
  readonly character: string | null
  readonly durationSeconds: number | null
  /** 仅稳定的相对引用（如项目内的文件名），不得是盘符路径或 URL。 */
  readonly relativeRef: string | null
  readonly available: boolean
  readonly issue: string | null
}

export type LibraryIssueCode =
  | 'DIRECTORY_NOT_SELECTED'
  | 'AUTHORIZATION_REQUIRED'
  | 'DIRECTORY_UNAVAILABLE'
  | 'PARTIAL_SCAN'
  | 'CUSTOM_LIBRARY_UNAVAILABLE'

export interface LibraryIssue {
  readonly code: LibraryIssueCode
  readonly message: string
  readonly assetId?: string
}

export type LibraryAccessState = 'granted' | 'required' | 'unavailable'

export interface LibraryAccess {
  readonly state: LibraryAccessState
  readonly message: string | null
}

export interface LibraryView {
  readonly access: LibraryAccess
  readonly items: readonly LibraryAsset[]
  readonly issues: readonly LibraryIssue[]
  readonly scannedAt: string
}

/**
 * `checkAuthorization` 不触发目录选择；取消选择返回 `ok(null)`。
 * `scan` 不修改授权，缺授权时返回 `ok` 且 `access.state !== 'granted'`。
 */
export interface LibraryPlatform {
  checkAuthorization(): Promise<PlatformResult<LibraryAccess>>
  chooseDirectory(): Promise<PlatformResult<LibraryView | null>>
  scan(): Promise<PlatformResult<LibraryView>>
}
