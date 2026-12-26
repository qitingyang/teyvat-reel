import { ref } from 'vue'
import { DEFAULT_COMPOSITION, reflowTimelineGap, type Timeline } from '@shared/domain/composition'
import type { LibrarySnapshot } from '@shared/domain/library'
import type { Project } from '@shared/domain/project'
import { buildTimeline } from '@renderer/features/compose/model/timeline'
import {
  audioInputsChanged,
  applyBatchOrder,
  applyElementOrder,
  applyTravelerCells,
  canReuseTimeline,
} from '@renderer/features/compose/model/timeline-reuse'
import {
  formatPreflightError,
  hasPreflightProblems,
  preflight,
} from '@renderer/features/project/preflight'
import { errorMessage } from '../errors'

type TimelineBuildResult = 'built' | 'blocked' | 'failed' | 'noop'

interface TimelineReuseResult {
  reused: boolean
  audioChanged: boolean
}

export function useTimelineSession(options: {
  getProject: () => Project | null
  getProjectId: () => string | null
  getLibrary: () => LibrarySnapshot | null
  setProjectError: (message: string | null) => void
}) {
  const timeline = ref<Timeline | null>(null)
  const timelineRevision = ref(0)
  let builtLibrary: LibrarySnapshot | null = null

  function reset(): void {
    timeline.value = null
    builtLibrary = null
  }

  function build(): TimelineBuildResult {
    const library = options.getLibrary()
    if (library === null) {
      reset()
      return 'noop'
    }

    const project = options.getProject()
    const projectId = options.getProjectId()
    if (project === null || projectId === null) {
      reset()
      options.setProjectError('请先打开一个项目')
      return 'blocked'
    }
    if (project.travelers.length === 0) {
      reset()
      options.setProjectError('项目里还没有旅行者，请先添加旅行者并选完七个元素')
      return 'blocked'
    }

    const check = preflight(project, library)
    if (hasPreflightProblems(check)) {
      reset()
      options.setProjectError(formatPreflightError(check))
      return 'blocked'
    }

    options.setProjectError(null)
    try {
      const next = buildTimeline(projectId, project, library, {
        ...DEFAULT_COMPOSITION,
        gap: project.gap,
      })
      timeline.value = next
      builtLibrary = library
      return 'built'
    } catch (cause) {
      reset()
      options.setProjectError(errorMessage(cause))
      return 'failed'
    }
  }

  function reuse(previous: Project | null, saved: Project): TimelineReuseResult {
    const live = timeline.value
    const library = options.getLibrary()
    const audioChanged =
      previous === null ||
      (builtLibrary !== null && library !== null && builtLibrary !== library) ||
      (previous !== null && audioInputsChanged(previous, saved))
    if (
      live === null ||
      builtLibrary === null ||
      library === null ||
      previous === null ||
      !canReuseTimeline(previous, saved, builtLibrary, library)
    ) {
      return { reused: false, audioChanged }
    }

    const projectId = options.getProjectId()
    if (projectId === null) return { reused: false, audioChanged }
    const cellResult = applyTravelerCells(live, projectId, saved.travelers)
    if (cellResult === 'mismatch') return { reused: false, audioChanged }
    const elementResult = applyElementOrder(live, saved.elementOrder)
    if (elementResult === 'mismatch') return { reused: false, audioChanged }
    const orderResult = applyBatchOrder(live, saved.order)
    if (orderResult === 'mismatch') return { reused: false, audioChanged }
    const orderChanged = elementResult === 'updated' || orderResult === 'updated'
    if (cellResult === 'updated' || orderChanged) timelineRevision.value += 1
    return { reused: true, audioChanged: orderChanged }
  }

  function reflowGap(gap: number): void {
    if (timeline.value !== null) reflowTimelineGap(timeline.value, gap)
  }

  function clear(): void {
    reset()
  }

  return { timeline, timelineRevision, build, reuse, reflowGap, clear }
}
