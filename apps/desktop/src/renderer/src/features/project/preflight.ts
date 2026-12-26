import { validateProjectForExport } from '@teyvat-reel/domain/validation'
import { describeCustomCharacter } from '@shared/domain/custom-library'
import type { Element, LibrarySnapshot } from '@shared/domain/library'
import type { Project, Traveler } from '@shared/domain/project'

interface MissingCharacter {
  traveler: Traveler
  element: Element
  character: string
  label: string
  suggestion: string | null
}

interface PreflightResult {
  missingCards: Traveler[]
  incompleteTravelers: Traveler[]
  missingCharacters: MissingCharacter[]
  emptySlots: number
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = previous[0]
    previous[0] = leftIndex
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const above = previous[rightIndex]
      previous[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + 1,
        diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return previous[right.length]
}

function closestCharacter(candidates: string[], target: string): string | null {
  let best: string | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const distance = editDistance(candidate, target)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

export function preflight(
  project: Project,
  library: Pick<LibrarySnapshot, 'clips' | 'custom'>,
): PreflightResult {
  const validation = validateProjectForExport(project, { clips: library.clips.clips })
  const travelersById = new Map(
    project.travelers.map((traveler) => [traveler.id, traveler] as const),
  )
  const missingCards: Traveler[] = []
  const incompleteTravelers: Traveler[] = []
  const missingCharacters: MissingCharacter[] = []
  const allNames = library.clips.clips.map((clip) => clip.character)

  for (const issue of validation.issues) {
    if (issue.code === 'MISSING_CARD' || issue.code === 'INCOMPLETE_TRAVELER') {
      const traveler =
        issue.travelerId === undefined ? undefined : travelersById.get(issue.travelerId)
      if (traveler === undefined) continue
      if (issue.code === 'MISSING_CARD') {
        missingCards.push(traveler)
      } else {
        incompleteTravelers.push(traveler)
      }
      continue
    }
    if (
      issue.code !== 'MISSING_CHARACTER' ||
      issue.travelerId === undefined ||
      issue.element === undefined ||
      issue.character === undefined
    ) {
      continue
    }
    const traveler = travelersById.get(issue.travelerId)
    if (traveler === undefined) continue
    const character = issue.character
    const custom = describeCustomCharacter(character, library.custom)
    if (custom !== null) {
      const name = custom.name
      let label: string
      if (custom.state === 'retired') {
        label = `自定义角色「${name ?? '未知角色'}」已删除`
      } else if (name !== null) {
        label = `自定义角色「${name}」素材不可用，请在自定义角色管理中替换素材`
      } else if (library.custom.status === 'corrupt') {
        label = '暂时无法使用自定义角色，请到自定义角色管理中查看'
      } else {
        label = '自定义角色暂时无法使用，请稍后重试'
      }
      missingCharacters.push({
        traveler,
        element: issue.element,
        character,
        label,
        suggestion: null,
      })
      continue
    }

    missingCharacters.push({
      traveler,
      element: issue.element,
      character,
      label: character,
      suggestion: closestCharacter(allNames, character),
    })
  }

  return {
    missingCards,
    incompleteTravelers,
    missingCharacters,
    emptySlots: validation.emptySlots,
  }
}

export function hasPreflightProblems(result: PreflightResult): boolean {
  return (
    result.emptySlots > 0 ||
    result.missingCards.length > 0 ||
    result.incompleteTravelers.length > 0 ||
    result.missingCharacters.length > 0
  )
}

export function formatPreflightError(result: PreflightResult): string {
  const parts: string[] = []

  if (result.emptySlots > 0) {
    parts.push(`还有 ${result.emptySlots} 个空位未填写`)
  }

  if (result.missingCards.length > 0) {
    const names = result.missingCards.map((traveler) => traveler.name).join('、')
    parts.push(`有 ${result.missingCards.length} 位旅行者还没有选择名片：${names}`)
  }

  if (result.incompleteTravelers.length > 0) {
    const names = result.incompleteTravelers.map((traveler) => traveler.name).join('、')
    parts.push(`有 ${result.incompleteTravelers.length} 位旅行者还没有选完七个元素：${names}`)
  }

  if (result.missingCharacters.length > 0) {
    const items = result.missingCharacters.map((item) => {
      const hint = item.suggestion === null ? '' : `，是否指「${item.suggestion}」？`
      return `${item.traveler.name} · ${item.element} · ${item.label}${hint}`
    })
    parts.push(`缺少这些角色素材：${items.join('；')}`)
  }

  return parts.join('。')
}
