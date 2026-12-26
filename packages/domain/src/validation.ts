import { ELEMENTS, type Element } from './library'
import { isLayoutAllowed, layoutCapacity } from './layout'
import { missingPicks, type Project } from './project'

export type ExportValidationIssueCode =
  | 'INVALID_LAYOUT'
  | 'EMPTY_SLOTS'
  | 'MISSING_CARD'
  | 'INCOMPLETE_TRAVELER'
  | 'MISSING_CHARACTER'
  | 'NO_TRAVELERS'

export interface ExportValidationIssue {
  code: ExportValidationIssueCode
  message: string
  travelerId?: string
  travelerName?: string
  element?: Element
  character?: string
}

export interface ExportValidationResult {
  ok: boolean
  issues: ExportValidationIssue[]
  emptySlots: number
}

/** 两端导出前都必须先通过此校验。 */
export function validateProjectForExport(
  project: Project,
  media: { clips: readonly { key: string }[] },
): ExportValidationResult {
  const issues: ExportValidationIssue[] = []
  const capacity = layoutCapacity(project.layout)
  const emptySlots = Math.max(0, capacity - project.travelers.length)

  if (project.travelers.length === 0) {
    issues.push({
      code: 'NO_TRAVELERS',
      message: '项目里还没有旅行者，请先添加旅行者并选完七个元素',
    })
  }
  if (!isLayoutAllowed(project.layout) || capacity !== project.travelers.length) {
    issues.push({
      code: 'INVALID_LAYOUT',
      message: `当前 ${project.layout.columns} × ${project.layout.rows} 布局与旅行者数量不匹配`,
    })
  }
  if (emptySlots > 0) {
    issues.push({ code: 'EMPTY_SLOTS', message: `还有 ${emptySlots} 个空位未填写` })
  }

  for (const traveler of project.travelers) {
    if (traveler.card === null) {
      issues.push({
        code: 'MISSING_CARD',
        travelerId: traveler.id,
        travelerName: traveler.name,
        message: `旅行者「${traveler.name}」还没有选择名片`,
      })
    }
    if (missingPicks(traveler).length > 0) {
      issues.push({
        code: 'INCOMPLETE_TRAVELER',
        travelerId: traveler.id,
        travelerName: traveler.name,
        message: `旅行者「${traveler.name}」还没有选完七个元素`,
      })
    }
  }

  const known = new Set(media.clips.map((clip) => clip.key))
  for (const element of ELEMENTS) {
    for (const traveler of project.travelers) {
      const character = (traveler.picks[element] ?? '').trim()
      if (character === '' || known.has(character)) continue
      issues.push({
        code: 'MISSING_CHARACTER',
        travelerId: traveler.id,
        travelerName: traveler.name,
        element,
        character,
        message: `缺少「${element}」元素的角色素材：${character}`,
      })
    }
  }

  return { ok: issues.length === 0, issues, emptySlots }
}
