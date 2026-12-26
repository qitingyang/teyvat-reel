import { ID_PATTERN } from '../../shared/domain/project'

export function assertProjectId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new Error('找不到该项目，请返回项目列表后重试。')
}
