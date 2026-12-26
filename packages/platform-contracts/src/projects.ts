import type { ProjectSummary } from '@teyvat-reel/domain'
import type { ProjectDocument } from '@teyvat-reel/project-format'
import type { PlatformResult } from './result'

export interface ProjectCreateInput {
  readonly name: string
  readonly travelerCount: number
}

/**
 * 读写单位是已校验的格式文档，而不是平台文件路径。
 * `read` 必须先完成迁移；`save` 必须拒绝路径、URI、原生句柄等字段。
 * `delete` 删除不存在项目时返回 `NOT_FOUND`。
 */
export interface ProjectStoragePlatform {
  list(): Promise<PlatformResult<readonly ProjectSummary[]>>
  create(input: ProjectCreateInput): Promise<PlatformResult<ProjectDocument>>
  read(id: string): Promise<PlatformResult<ProjectDocument>>
  save(document: ProjectDocument): Promise<PlatformResult<ProjectDocument>>
  rename(id: string, name: string): Promise<PlatformResult<ProjectSummary>>
  delete(id: string): Promise<PlatformResult<null>>
}
