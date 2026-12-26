<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ListOrdered, Scissors, UsersRound } from 'lucide-vue-next'
import AppShell from './app/components/AppShell.vue'
import { useAudioPreview } from './app/composables/useAudioPreview'
import { useLibrary } from './app/composables/useLibrary'
import {
  useProjectSession,
  type CenterTab,
  type SavedProject,
} from './app/composables/useProjectSession'
import { useSettings } from './app/composables/useSettings'
import { useTimelineSession } from './app/composables/useTimelineSession'
import { errorMessage } from './app/errors'
import MultitrackTimeline from '@renderer/features/compose/MultitrackTimeline.vue'
import ExportPanel from '@renderer/features/export/ExportPanel.vue'
import CustomLibraryDialog from '@renderer/features/custom-library/CustomLibraryDialog.vue'
import MaterialPanel from '@renderer/features/library/MaterialPanel.vue'
import BatchOrder from '@renderer/features/project/BatchOrder.vue'
import ProjectHome from '@renderer/features/project/ProjectHome.vue'
import TravelerDetail from '@renderer/features/project/TravelerDetail.vue'
import TravelerList from '@renderer/features/project/TravelerList.vue'
import {
  formatPreflightError,
  hasPreflightProblems,
  preflight,
} from '@renderer/features/project/preflight'
import SettingsDialog from '@renderer/features/settings/SettingsDialog.vue'
import type { CardCropPayload } from '@shared/domain/card-crop'
import type { ClipRef, LibrarySnapshot } from '@shared/domain/library'
import type { Project } from '@shared/domain/project'
import type { ProgressBarPlacement } from '@shared/domain/progress-bar'
import { DEFAULT_EXPORT_SETTINGS, type ExportSettings } from '@shared/domain/export-rules'
import type { SettingsSnapshot } from '@shared/domain/settings'
import { api } from './platform/api'

let reflowGap: (gap: number) => void = () => undefined
const projectState = useProjectSession({ onGapReflow: (gap) => reflowGap(gap) })
const libraryState = useLibrary()
const timelineState = useTimelineSession({
  getProject: () => projectState.currentProject.value,
  getProjectId: () => projectState.currentProjectId.value,
  getLibrary: () => libraryState.library.value,
  setProjectError: projectState.setError,
})
reflowGap = (gap) => timelineState.reflowGap(gap)
const audioState = useAudioPreview(
  () => timelineState.timeline.value,
  () => projectState.bgmSelection.value,
  () => libraryState.library.value,
)

const {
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
  openProject: openProjectState,
  createProject,
  renameProject,
  removeProject,
  saveProject: saveProjectState,
  pickCard: pickCardState,
  applyCardCrop: applyCardCropState,
  saveBgmChange,
  handleGapChange,
  flushGapSave,
  awaitPendingWrites,
  leaveProject,
} = projectState

const exportSettings = ref<ExportSettings>({ ...DEFAULT_EXPORT_SETTINGS })
let exportSettingsLoadToken = 0
let exportSettingsSaveRevision = 0

watch(currentProjectId, async (id) => {
  const token = ++exportSettingsLoadToken
  exportSettingsSaveRevision += 1
  exportSettings.value = { ...DEFAULT_EXPORT_SETTINGS }
  if (id === null) return
  try {
    const loaded = await api.projects.getExportSettings(id)
    if (token !== exportSettingsLoadToken) return
    exportSettings.value = loaded
  } catch (cause) {
    if (token !== exportSettingsLoadToken) return
    setError(errorMessage(cause))
  }
})

async function handleExportSettingsChange(next: ExportSettings): Promise<void> {
  const id = currentProjectId.value
  if (id === null) return
  const revision = ++exportSettingsSaveRevision
  try {
    const saved = await api.projects.saveExportSettings(id, next)
    if (revision === exportSettingsSaveRevision && currentProjectId.value === id) {
      exportSettings.value = saved
    }
  } catch (cause) {
    if (revision !== exportSettingsSaveRevision || currentProjectId.value !== id) return
    exportSettings.value = { ...exportSettings.value }
    setError(errorMessage(cause))
  }
}

const {
  open: settingsOpen,
  snapshot: settingsSnapshot,
  error: settingsError,
  load: loadSettings,
  openDialog: openSettingsDialog,
  closeDialog: closeSettings,
  applySnapshot: applySettingsSnapshot,
} = useSettings()

const {
  library,
  error: libraryError,
  applySnapshot: applyLibrarySnapshot,
  refresh: refreshLibrary,
  refreshForDialog: refreshLibraryForDialog,
  selectFolder: selectLibraryFolder,
} = libraryState

const { timeline, timelineRevision, clear: clearTimeline, reuse: reuseTimeline } = timelineState
const { normalizedAudio, audioBusy, audioError, audioProgress, prepareAudio, resetAudioPreview } =
  audioState

const customLibraryOpen = ref(false)
let pendingProjectRefresh = false

const clipCatalog = computed(() => (library.value?.configured ? library.value.clips : null))
const root = computed(() => settingsSnapshot.value?.materialRoot ?? null)
const voiceScope = computed(() => library.value?.voices ?? null)
const voiceConfigured = computed(() => library.value?.configured ?? false)
const voiceError = computed(() => (library.value === null ? libraryError.value : null))

const characterClips = computed<ClipRef[]>(() => clipCatalog.value?.clips ?? [])

const preflightResult = computed(() => {
  const project = currentProject.value
  const currentLibrary = library.value
  if (project === null || currentLibrary === null || !currentLibrary.configured) return null
  return preflight(project, currentLibrary)
})

const timelineBlocked = computed(
  () => preflightResult.value !== null && hasPreflightProblems(preflightResult.value),
)

const timelineBlockMessage = computed(() =>
  preflightResult.value === null ? '' : formatPreflightError(preflightResult.value),
)

const timelineStatusMessage = computed(() => {
  if (busy.value) return '正在准备素材和时间线…'
  if (clipCatalog.value === null) return '请先在左侧选择素材包。'
  if (clipCatalog.value.total === 0) return '素材包里没有找到角色片段。'
  if (currentProject.value === null || currentProject.value.travelers.length === 0) {
    return '先在旅行者设置中添加旅行者。'
  }
  if (timelineBlocked.value) return timelineBlockMessage.value
  if (projectError.value !== null) return projectError.value
  return '时间线还没有生成。'
})

type PrimaryAction = 'select-folder' | 'change-folder' | 'export'

const primaryAction = computed<PrimaryAction | null>(() => {
  if (busy.value || audioBusy.value || audioError.value !== null) return null
  if (root.value === null) return 'select-folder'
  if (clipCatalog.value === null) return 'change-folder'
  if (clipCatalog.value.total === 0) return null
  if (currentProject.value === null || currentProject.value.travelers.length === 0) return null
  if (timelineBlocked.value) return null
  if (timeline.value === null) return null
  if (normalizedAudio.value === null) return null
  return 'export'
})

function clearTimelineState(): void {
  clearTimeline()
}

function clearPreviewState(): void {
  clearTimeline()
  resetAudioPreview()
}

function rebuildTimeline(): void {
  if (clipCatalog.value === null) return
  if (timelineState.build() !== 'built') {
    clearPreviewState()
    return
  }
  prepareAudio()
}

function applySavedProject(saved: SavedProject): void {
  if (exporting.value) {
    pendingProjectRefresh = true
    return
  }
  const reuse = reuseTimeline(saved.previous, saved.saved)
  if (reuse.reused) {
    if (reuse.audioChanged) prepareAudio()
    return
  }
  if (reuse.audioChanged) clearPreviewState()
  else clearTimelineState()
  if (centerTab.value === 'timeline') ensureTimeline()
}

function flushPendingProjectRefresh(): void {
  if (!pendingProjectRefresh || customLibraryOpen.value || exporting.value) return
  pendingProjectRefresh = false
  clearPreviewState()
  if (
    view.value === 'project' &&
    currentProject.value !== null &&
    clipCatalog.value !== null &&
    currentProject.value.travelers.length > 0
  ) {
    rebuildTimeline()
  }
}

function handleCustomLibraryUpdated(snapshot: LibrarySnapshot): void {
  applyLibrarySnapshot(snapshot)
  pendingProjectRefresh = true
  flushPendingProjectRefresh()
}

async function openCustomLibraryFromSettings(): Promise<void> {
  closeSettings()
  await nextTick()
  await nextTick()
  await openCustomLibrary()
}

async function openCustomLibrary(): Promise<void> {
  customLibraryOpen.value = true
  const snapshot = await refreshLibraryForDialog()
  if (snapshot !== null) {
    pendingProjectRefresh = true
    flushPendingProjectRefresh()
  }
}

function closeCustomLibrary(): void {
  customLibraryOpen.value = false
  flushPendingProjectRefresh()
}

watch(exporting, (active) => {
  if (!active) flushPendingProjectRefresh()
})

function ensureTimeline(): void {
  if (
    timeline.value !== null ||
    clipCatalog.value === null ||
    currentProject.value === null ||
    currentProject.value.travelers.length === 0
  ) {
    return
  }
  rebuildTimeline()
}

async function openProject(id: string): Promise<void> {
  clearPreviewState()
  const project = await openProjectState(id)
  if (project === null) return
  await selectDefaultBgmIfMissing()
  if (centerTab.value === 'timeline') ensureTimeline()
}

async function handleSaveProject(project: Project): Promise<void> {
  const saved = await saveProjectState(project)
  if (saved === null) return
  applySavedProject(saved)
}

async function pickCard(travelerId: string): Promise<void> {
  const saved = await pickCardState(travelerId)
  if (saved === null) return
  applySavedProject(saved)
}

async function applyCardCrop(travelerId: string, payload: CardCropPayload): Promise<void> {
  const saved = await applyCardCropState(travelerId, payload)
  if (saved === null) return
  applySavedProject(saved)
}

async function changeBgm(fileName: string | null): Promise<void> {
  const project = currentProject.value
  if (project === null || project.bgm === fileName) return
  if (!(await saveBgmChange({ bgm: fileName }))) return
  prepareAudio()
}

async function changeBgmGain(value: number): Promise<void> {
  const project = currentProject.value
  if (project === null || project.bgmGainDb === value) return
  if (!(await saveBgmChange({ bgmGainDb: value }))) return
  prepareAudio()
}

async function changeProgressBarPlacement(placement: ProgressBarPlacement): Promise<void> {
  const project = currentProject.value
  if (
    project === null ||
    project.progressBarPlacement === placement ||
    busy.value ||
    exporting.value
  ) {
    return
  }
  await saveProjectState({ ...project, progressBarPlacement: placement })
}

const bgmFileSignature = computed(() => {
  const current = library.value
  if (current === null || !current.configured) return ''
  return current.bgm.files.map((file) => file.fileName).join('\n')
})

async function selectDefaultBgmIfMissing(): Promise<void> {
  const project = currentProject.value
  if (
    view.value !== 'project' ||
    project === null ||
    project.bgm !== null ||
    busy.value ||
    exporting.value
  ) {
    return
  }
  const current = library.value
  if (current === null || !current.configured) return
  const fileName = current.bgm.files[0]?.fileName
  if (fileName === undefined) return
  const projectId = currentProjectId.value
  if (!(await saveBgmChange({ bgm: fileName })) || currentProjectId.value !== projectId) return
  prepareAudio()
}

watch(bgmFileSignature, async () => {
  await selectDefaultBgmIfMissing()
  if (view.value === 'project' && centerTab.value === 'timeline') ensureTimeline()
})

async function selectFolder(): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const result = await selectLibraryFolder()
    if (result === null) return
    applySettingsSnapshot(result.settings)
    clearPreviewState()
    if (
      view.value === 'project' &&
      centerTab.value === 'timeline' &&
      result.library.configured &&
      result.library.clips.total > 0
    ) {
      rebuildTimeline()
    }
  } finally {
    busy.value = false
  }
}

function selectCenterTab(tab: CenterTab): void {
  centerTab.value = tab
  if (tab === 'timeline') {
    setError(null)
    ensureTimeline()
  }
}

async function backToHome(): Promise<void> {
  await flushGapSave()
  await awaitPendingWrites()
  pendingProjectRefresh = false
  clearPreviewState()
  leaveProject()
  try {
    await refreshProjects()
  } catch (cause) {
    setError(errorMessage(cause))
  }
}

async function openSettings(): Promise<void> {
  try {
    await openSettingsDialog()
  } catch (cause) {
    setError(errorMessage(cause))
  }
}

async function handleSettingsSaved(snapshot: SettingsSnapshot): Promise<void> {
  const previous = settingsSnapshot.value
  const previousRoot = previous?.materialRoot ?? null
  applySettingsSnapshot(snapshot)

  if (previous?.effectiveProjectDataRoot !== snapshot.effectiveProjectDataRoot) {
    await backToHome()
  } else {
    try {
      await refreshProjects()
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  if (snapshot.materialRoot !== previousRoot) {
    clearPreviewState()
    const refreshed = await refreshLibrary()
    if (
      refreshed?.configured &&
      refreshed.clips.total > 0 &&
      currentProject.value !== null &&
      view.value === 'project' &&
      centerTab.value === 'timeline'
    ) {
      rebuildTimeline()
    }
    return
  }

  if (centerTab.value === 'timeline') ensureTimeline()
}

onMounted(async () => {
  const [projectsResult, settingsResult] = await Promise.allSettled([
    refreshProjects(),
    loadSettings(),
  ])
  if (projectsResult.status === 'rejected') setError(errorMessage(projectsResult.reason))
  if (settingsResult.status === 'rejected') {
    setError(projectError.value ?? errorMessage(settingsResult.reason))
  }
  await refreshLibrary()
})
</script>

<template>
  <AppShell v-if="view === 'home'" @open-settings="openSettings">
    <template #center>
      <ProjectHome
        :projects="projects"
        :busy="busy"
        :error="projectError"
        :settings-error="settingsError"
        @open="openProject"
        @create="createProject"
        @rename="renameProject"
        @remove="removeProject"
      />
    </template>
  </AppShell>

  <AppShell v-else :right-visible="centerTab === 'timeline'" @open-settings="openSettings">
    <template #left>
      <section class="project-header">
        <button type="button" class="back-button" :disabled="busy || exporting" @click="backToHome">
          <ArrowLeft :size="16" aria-hidden="true" />
          返回项目列表
        </button>
        <h2 class="project-name" :title="currentProjectName">{{ currentProjectName }}</h2>
        <p v-if="projectError" class="project-error" role="alert">{{ projectError }}</p>
      </section>
      <TravelerList
        v-if="currentProject"
        :project-id="currentProjectId ?? ''"
        :project="currentProject"
        :selected-id="selectedTravelerId"
        :busy="busy"
        @update="handleSaveProject"
        @select="selectedTravelerId = $event"
      />
      <MaterialPanel
        :library="library"
        :root="root"
        :busy="busy"
        :error="libraryError"
        :bgm="currentProject?.bgm ?? null"
        :bgm-gain-db="currentProject?.bgmGainDb ?? -18"
        :primary="primaryAction === 'select-folder' || primaryAction === 'change-folder'"
        @select="selectFolder"
        @bgm-change="changeBgm"
        @bgm-gain-change="changeBgmGain"
        @open-custom-library="openCustomLibrary"
      />
    </template>

    <template #center>
      <template v-if="currentProject">
        <div class="project-workspace">
          <div class="workspace-bar">
            <div class="project-tabs" role="tablist" aria-label="项目工作区">
              <button
                type="button"
                role="tab"
                class="project-tab"
                :class="{ selected: centerTab === 'timeline' }"
                :aria-selected="centerTab === 'timeline'"
                @click="selectCenterTab('timeline')"
              >
                <Scissors :size="14" aria-hidden="true" />
                剪辑
              </button>
              <button
                type="button"
                role="tab"
                class="project-tab"
                :class="{ selected: centerTab === 'travelers' }"
                :aria-selected="centerTab === 'travelers'"
                @click="selectCenterTab('travelers')"
              >
                <UsersRound :size="14" aria-hidden="true" />
                旅行者设置
              </button>
              <button
                type="button"
                role="tab"
                class="project-tab"
                :class="{ selected: centerTab === 'order' }"
                :aria-selected="centerTab === 'order'"
                @click="selectCenterTab('order')"
              >
                <ListOrdered :size="14" aria-hidden="true" />
                批次顺序
              </button>
            </div>
            <span class="workspace-note">
              {{
                timeline
                  ? `${timeline.sections.length} 个元素段落`
                  : '素材准备好后会自动生成剪辑时间线'
              }}
            </span>
          </div>

          <p v-if="settingsError" class="timeline-block" role="alert">
            {{ settingsError }}
          </p>
          <p v-if="voiceError" class="timeline-block" role="alert">
            暂时无法加载角色语音：{{ voiceError }}。时间线将不包含角色语音。
          </p>
          <p v-if="timelineBlocked" class="timeline-block" role="status">
            {{ timelineBlockMessage }}
          </p>

          <MultitrackTimeline
            v-if="timeline"
            v-show="centerTab === 'timeline'"
            class="timeline-panel"
            :timeline="timeline"
            :timeline-revision="timelineRevision"
            :active="centerTab === 'timeline'"
            :bgm="bgmSelection"
            :progress-bar-placement="currentProject?.progressBarPlacement ?? 'off'"
            :audio="normalizedAudio"
            :audio-busy="audioBusy"
            :audio-error="audioError"
            :busy="busy"
            @gap-change="handleGapChange"
          />
          <section v-if="centerTab === 'timeline' && !timeline" class="timeline-empty">
            <h2 class="empty-title">剪辑时间线</h2>
            <p class="empty-hint">{{ timelineStatusMessage }}</p>
            <div class="timeline-empty-actions">
              <button
                v-if="timelineBlocked"
                type="button"
                class="btn"
                @click="selectCenterTab('travelers')"
              >
                去完善旅行者设置
              </button>
              <button
                v-else
                type="button"
                class="btn-primary"
                :disabled="
                  busy ||
                  clipCatalog === null ||
                  clipCatalog.total === 0 ||
                  currentProject.travelers.length === 0
                "
                @click="rebuildTimeline"
              >
                重新生成
              </button>
            </div>
          </section>
          <TravelerDetail
            v-if="centerTab === 'travelers'"
            :project-id="currentProjectId ?? ''"
            :project="currentProject"
            :selected-id="selectedTravelerId"
            :clips="characterClips"
            :voice="voiceScope"
            :voice-configured="voiceConfigured"
            :voice-error="voiceError"
            :custom-library="library?.custom ?? null"
            :busy="busy"
            @update="handleSaveProject"
            @select-card="pickCard"
            @apply-card-crop="applyCardCrop"
          />
          <BatchOrder
            v-if="centerTab === 'order'"
            :project="currentProject"
            :library="library"
            :busy="busy"
            @update="handleSaveProject"
          />
        </div>
      </template>
    </template>

    <template #right>
      <template v-if="timeline">
        <ExportPanel
          :timeline="timeline"
          :audio="normalizedAudio"
          :audio-busy="audioBusy"
          :audio-error="audioError"
          :audio-progress="audioProgress"
          :primary="primaryAction === 'export'"
          :settings-busy="busy"
          :progress-bar-placement="currentProject?.progressBarPlacement ?? 'off'"
          :export-settings="exportSettings"
          @prepare-audio="prepareAudio"
          @exporting-change="exporting = $event"
          @progress-bar-change="changeProgressBarPlacement"
          @export-settings-change="handleExportSettingsChange"
        />
      </template>
      <p v-else class="right-empty">
        {{
          clipCatalog === null ? '选择素材包后，这里显示导出。' : '剪辑时间线生成后，这里显示导出。'
        }}
      </p>
    </template>
  </AppShell>

  <SettingsDialog
    :open="settingsOpen"
    :snapshot="settingsSnapshot"
    :custom-library="library?.custom ?? null"
    @close="closeSettings"
    @saved="handleSettingsSaved"
    @open-custom-library="openCustomLibraryFromSettings"
  />

  <CustomLibraryDialog
    :open="customLibraryOpen"
    :library="library"
    :error="libraryError"
    @close="closeCustomLibrary"
    @updated="handleCustomLibraryUpdated"
  />
</template>

<style scoped>
.project-workspace {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  min-height: 100%;
}

.timeline-panel {
  flex: 1;
  min-height: 640px;
}

.project-header {
  padding: var(--spacing-3) var(--spacing-4) 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  border-bottom: 1px solid var(--color-border-subtle);
  padding-bottom: var(--spacing-3);
}

.back-button {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: 0;
  border: 0;
  background-color: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
  transition: color var(--duration-fast) var(--ease-standard);
}

.back-button:hover:not(:disabled) {
  color: var(--color-fg-1);
}

.back-button:disabled {
  color: var(--color-fg-disabled);
  cursor: not-allowed;
}

.project-name {
  margin: 0;
  font-size: var(--text-heading);
  line-height: var(--text-heading--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.project-error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-err);
}

.workspace-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  flex: none;
  min-height: 40px;
  border-bottom: 1px solid var(--color-border-subtle);
}

.project-tabs {
  display: flex;
  gap: 2px;
  align-self: stretch;
}

.project-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--spacing-3);
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background-color: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.project-tab:hover {
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.project-tab.selected {
  border-bottom-color: var(--color-primary);
  background-color: transparent;
  color: var(--color-fg-1);
}

.project-tab svg {
  opacity: 0.65;
}

.project-tab.selected svg {
  opacity: 1;
}

.workspace-note {
  overflow: hidden;
  padding-right: var(--spacing-1);
  color: var(--color-fg-3);
  font-size: var(--text-caption);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.timeline-block {
  margin: 0;
  padding: var(--spacing-2) var(--spacing-3);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-warn);
  font-size: var(--text-caption);
  line-height: 1.6;
}

.timeline-empty {
  display: flex;
  flex: 1;
  min-height: 320px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  border: 1px dashed var(--color-border-subtle);
  border-radius: var(--radius-lg);
  background-color: var(--color-bg-1);
  text-align: center;
}

.timeline-empty-actions {
  display: flex;
  gap: var(--spacing-2);
  margin-top: var(--spacing-1);
}

.right-empty {
  margin: 0;
  padding: var(--spacing-4);
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}
</style>
