import { computed, ref } from 'vue'
import type { CardCropPayload } from '@shared/domain/card-crop'
import { clampGap } from '@shared/domain/composition'
import type { Project, ProjectSummary } from '@shared/domain/project'
import type { BgmSelection } from '@renderer/core/audio/tracks'
import { api } from '@renderer/platform/api'
import { errorMessage } from '../errors'

type View = 'home' | 'project'
export type CenterTab = 'timeline' | 'travelers' | 'order'

export interface SavedProject {
  previous: Project | null
  saved: Project
}

/** Vue 代理对象无法通过 IPC 桥，必须解包成普通对象。 */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/** 名单里被移除的旅行者，其名片与名片原图不再有人引用。 */
function releasedCardNames(
  previous: Project | null,
  next: Project,
): Array<string | null | undefined> {
  if (previous === null) return []
  const remaining = new Set(next.travelers.map((traveler) => traveler.id))
  const names: Array<string | null | undefined> = []
  for (const traveler of previous.travelers) {
    if (remaining.has(traveler.id)) continue
    names.push(traveler.card, traveler.cardSource)
  }
  return names
}

export function useProjectSession(options: { onGapReflow: (gap: number) => void }) {
  const view = ref<View>('home')
  const projects = ref<ProjectSummary[]>([])
  const projectError = ref<string | null>(null)
  const currentProjectId = ref<string | null>(null)
  const currentProjectName = ref('')
  const currentProject = ref<Project | null>(null)
  const selectedTravelerId = ref<string | null>(null)
  const centerTab = ref<CenterTab>('timeline')
  const busy = ref(false)
  const exporting = ref(false)

  const bgmSelection = computed<BgmSelection | null>(() => {
    const project = currentProject.value
    if (project === null || project.bgm === null) return null
    return { fileName: project.bgm, gainDb: project.bgmGainDb }
  })

  let gapSaveTimer: number | null = null
  let writeChain: Promise<void> = Promise.resolve()

  function setError(message: string | null): void {
    projectError.value = message
  }

  async function removeUnusedCards(
    id: string,
    fileNames: Array<string | null | undefined>,
  ): Promise<void> {
    const names = new Set(fileNames.filter((name): name is string => Boolean(name)))
    const results = await Promise.allSettled(
      [...names].map((fileName) => api.projects.removeUnusedCard(id, fileName)),
    )
    if (results.some((result) => result.status === 'rejected')) {
      projectError.value = '有旧图片没能清理，可以稍后重试，或手动删除项目文件夹里的多余图片。'
    }
  }

  async function refreshProjects(): Promise<void> {
    projects.value = await api.projects.list()
  }

  async function openProject(id: string): Promise<Project | null> {
    busy.value = true
    projectError.value = null
    try {
      const project = await api.projects.read(id)
      const summary = projects.value.find((item) => item.id === id)
      currentProjectId.value = id
      currentProjectName.value = summary?.name ?? ''
      currentProject.value = project
      selectedTravelerId.value = project.travelers[0]?.id ?? null
      centerTab.value = project.travelers.length > 0 ? 'timeline' : 'travelers'
      view.value = 'project'
      return project
    } catch (cause) {
      projectError.value = errorMessage(cause)
      return null
    } finally {
      busy.value = false
    }
  }

  async function createProject(name: string, count: number): Promise<void> {
    busy.value = true
    projectError.value = null
    try {
      await api.projects.create(name, count)
      await refreshProjects()
    } catch (cause) {
      projectError.value = errorMessage(cause)
    } finally {
      busy.value = false
    }
  }

  async function renameProject(id: string, name: string): Promise<void> {
    busy.value = true
    projectError.value = null
    try {
      await api.projects.rename(id, name)
      await refreshProjects()
      if (currentProjectId.value === id) currentProjectName.value = name.trim()
    } catch (cause) {
      projectError.value = errorMessage(cause)
    } finally {
      busy.value = false
    }
  }

  async function removeProject(id: string): Promise<void> {
    busy.value = true
    projectError.value = null
    try {
      await api.projects.delete(id)
      await refreshProjects()
    } catch (cause) {
      projectError.value = errorMessage(cause)
    } finally {
      busy.value = false
    }
  }

  function writeProjectQueued(id: string, project: Project): Promise<Project> {
    const snapshot = plain(project)
    const write = writeChain.then(() => api.projects.write(id, snapshot))
    writeChain = write.then(
      () => undefined,
      () => undefined,
    )
    return write
  }

  async function saveProject(project: Project): Promise<SavedProject | null> {
    const id = currentProjectId.value
    if (id === null) return null
    const previous = currentProject.value
    busy.value = true
    projectError.value = null
    try {
      const saved = await writeProjectQueued(id, project)
      await removeUnusedCards(id, releasedCardNames(previous, saved))
      if (currentProjectId.value !== id) return null
      currentProject.value = saved
      return { previous, saved }
    } catch (cause) {
      projectError.value = errorMessage(cause)
      return null
    } finally {
      busy.value = false
    }
  }

  async function pickCard(travelerId: string): Promise<SavedProject | null> {
    const id = currentProjectId.value
    const project = currentProject.value
    if (id === null || project === null) return null
    const previousTraveler = project.travelers.find((traveler) => traveler.id === travelerId)
    busy.value = true
    projectError.value = null
    let selectedFileName: string | null = null
    try {
      const fileName = await api.projects.selectCard(id)
      if (fileName === null) return null
      selectedFileName = fileName
      const travelers = project.travelers.map((traveler) =>
        traveler.id === travelerId
          ? {
              ...traveler,
              card: fileName,
              cardSource: undefined,
              cardCrop: undefined,
            }
          : traveler,
      )
      const saved = await writeProjectQueued(id, { ...project, travelers })
      await removeUnusedCards(id, [previousTraveler?.card, previousTraveler?.cardSource])
      if (currentProjectId.value !== id) return null
      currentProject.value = saved
      return { previous: project, saved }
    } catch (cause) {
      if (selectedFileName !== null) await removeUnusedCards(id, [selectedFileName])
      projectError.value = errorMessage(cause)
      return null
    } finally {
      busy.value = false
    }
  }

  async function applyCardCrop(
    travelerId: string,
    payload: CardCropPayload,
  ): Promise<SavedProject | null> {
    const id = currentProjectId.value
    const project = currentProject.value
    if (id === null || project === null || busy.value) return null
    const previousTraveler = project.travelers.find((traveler) => traveler.id === travelerId)
    if (
      previousTraveler === undefined ||
      previousTraveler.card === null ||
      (previousTraveler.cardSource ?? previousTraveler.card) !== payload.sourceName
    ) {
      return null
    }

    busy.value = true
    projectError.value = null
    let savedFileName: string | null = null
    try {
      savedFileName = await api.projects.saveCroppedCard(id, payload.extension, payload.data)
      const travelers = project.travelers.map((traveler) =>
        traveler.id === travelerId
          ? {
              ...traveler,
              card: savedFileName,
              cardSource: payload.sourceName,
              cardCrop: payload.crop,
            }
          : traveler,
      )
      const saved = await writeProjectQueued(id, { ...project, travelers })
      await removeUnusedCards(id, [previousTraveler.card])
      if (currentProjectId.value !== id) return null
      currentProject.value = saved
      return { previous: project, saved }
    } catch (cause) {
      if (savedFileName !== null) await removeUnusedCards(id, [savedFileName])
      projectError.value = errorMessage(cause)
      return null
    } finally {
      busy.value = false
    }
  }

  async function saveBgmChange(
    patch: Partial<Pick<Project, 'bgm' | 'bgmGainDb'>>,
  ): Promise<boolean> {
    const id = currentProjectId.value
    const project = currentProject.value
    if (id === null || project === null || busy.value) return false
    busy.value = true
    projectError.value = null
    try {
      const saved = await writeProjectQueued(id, { ...project, ...patch })
      if (currentProjectId.value !== id) return false
      currentProject.value = saved
      return true
    } catch (cause) {
      projectError.value = errorMessage(cause)
      return false
    } finally {
      busy.value = false
    }
  }

  function scheduleGapSave(): void {
    if (gapSaveTimer !== null) window.clearTimeout(gapSaveTimer)
    gapSaveTimer = window.setTimeout(() => {
      gapSaveTimer = null
      void persistGap()
    }, 300)
  }

  async function persistGap(): Promise<void> {
    if (busy.value) {
      scheduleGapSave()
      return
    }
    await writeChain
    if (busy.value) {
      scheduleGapSave()
      return
    }
    const id = currentProjectId.value
    const project = currentProject.value
    if (id === null || project === null) return
    try {
      await writeProjectQueued(id, project)
    } catch (cause) {
      projectError.value = errorMessage(cause)
    }
  }

  function handleGapChange(value: number): void {
    if (busy.value) return
    const project = currentProject.value
    if (project === null) return
    const gap = clampGap(value)
    if (project.gap === gap) return

    project.gap = gap
    options.onGapReflow(gap)
    scheduleGapSave()
  }

  async function flushGapSave(): Promise<void> {
    if (gapSaveTimer === null) return
    window.clearTimeout(gapSaveTimer)
    gapSaveTimer = null
    await persistGap()
  }

  async function awaitPendingWrites(): Promise<void> {
    await writeChain
  }

  function leaveProject(): void {
    view.value = 'home'
    currentProjectId.value = null
    currentProjectName.value = ''
    currentProject.value = null
    selectedTravelerId.value = null
    exporting.value = false
    centerTab.value = 'timeline'
    projectError.value = null
  }

  return {
    view,
    projects,
    projectError,
    currentProjectId,
    currentProjectName,
    currentProject,
    selectedTravelerId,
    centerTab,
    busy,
    exporting,
    bgmSelection,
    setError,
    refreshProjects,
    openProject,
    createProject,
    renameProject,
    removeProject,
    saveProject,
    pickCard,
    applyCardCrop,
    saveBgmChange,
    handleGapChange,
    flushGapSave,
    awaitPendingWrites,
    leaveProject,
  }
}
