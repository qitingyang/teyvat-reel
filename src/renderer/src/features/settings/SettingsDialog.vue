<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import ModalDialog from '@renderer/core/ui/ModalDialog.vue'
import { errorMessage } from '@renderer/app/errors'
import type { CustomLibrarySnapshot } from '@shared/domain/custom-library'
import type { Settings, SettingsSnapshot, ThemeMode } from '@shared/domain/settings'
import type { UpdateSource, UpdateState } from '@shared/domain/update'
import { api } from '@renderer/platform/api'

const props = defineProps<{
  open: boolean
  snapshot: SettingsSnapshot | null
  customLibrary: CustomLibrarySnapshot | null
}>()

const emit = defineEmits<{
  close: []
  saved: [snapshot: SettingsSnapshot]
  'open-custom-library': []
}>()

type PathField = 'materialRoot' | 'exportDir' | 'projectDataRoot'

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'dark', label: '深色' },
  { value: 'light', label: '浅色' },
  { value: 'system', label: '跟随系统' },
]

const UPDATE_SOURCE_OPTIONS: { value: UpdateSource; label: string }[] = [
  { value: 'cnb', label: 'CNB（推荐）' },
  { value: 'github', label: 'GitHub' },
]

const UPDATE_SOURCE_LABELS: Record<UpdateSource, string> = {
  cnb: 'CNB',
  github: 'GitHub',
}

const draft = reactive<Settings>({
  materialRoot: null,
  exportDir: null,
  projectDataRoot: null,
  theme: 'dark',
  updateSource: 'cnb',
})

const busy = ref(false)
const error = ref<string | null>(null)
const customAvailable = computed(
  () => props.customLibrary?.characters.filter((character) => character.available).length ?? 0,
)
const customUnavailable = computed(
  () => props.customLibrary?.characters.filter((character) => !character.available).length ?? 0,
)

const updateState = ref<UpdateState | null>(null)
const updateRequestError = ref<string | null>(null)
const updateBusy = ref(false)
const updateInstalling = ref(false)
let unsubscribeUpdate: (() => void) | null = null

const updateCheckDisabled = computed(
  () =>
    updateBusy.value ||
    updateState.value === null ||
    updateState.value.phase === 'checking' ||
    updateState.value.phase === 'downloading',
)

const updateSourceText = computed(() => {
  const source = updateState.value?.source
  if (source === undefined || source === null) return null
  const label = UPDATE_SOURCE_LABELS[source]
  return updateState.value?.mode === 'portable' ? `下载页面：${label}` : `下载来源：${label}`
})

function formatBytes(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return ''
  if (value < 1024) return `${Math.round(value)} B`
  const units = ['KB', 'MB', 'GB']
  let amount = value / 1024
  let index = 0
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024
    index += 1
  }
  return `${amount >= 100 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index] ?? 'GB'}`
}

async function refreshUpdateState(): Promise<void> {
  try {
    updateState.value = await api.update.getState()
  } catch (cause) {
    updateRequestError.value = errorMessage(cause, '无法获取更新信息，请稍后重试。')
  }
}

async function checkForUpdates(): Promise<void> {
  if (updateBusy.value) return
  updateBusy.value = true
  updateRequestError.value = null
  try {
    updateState.value = await api.update.check()
  } catch (cause) {
    updateRequestError.value = errorMessage(cause, '检查更新失败，请稍后重试。')
  } finally {
    updateBusy.value = false
  }
}

async function downloadUpdate(): Promise<void> {
  if (updateBusy.value) return
  updateBusy.value = true
  updateRequestError.value = null
  try {
    updateState.value = await api.update.download()
  } catch (cause) {
    updateRequestError.value = errorMessage(cause, '下载更新失败，请稍后重试。')
  } finally {
    updateBusy.value = false
  }
}

async function installUpdate(): Promise<void> {
  if (updateBusy.value || updateInstalling.value) return
  updateInstalling.value = true
  updateRequestError.value = null
  try {
    await api.update.install()
  } catch (cause) {
    updateRequestError.value = errorMessage(cause, '暂时无法安装更新，请稍后重试。')
  } finally {
    updateInstalling.value = false
  }
}

async function openReleasePage(): Promise<void> {
  updateRequestError.value = null
  try {
    await api.update.openReleasePage()
  } catch (cause) {
    updateRequestError.value = errorMessage(cause, '暂时无法打开下载页面，请稍后重试。')
  }
}

onMounted(() => {
  unsubscribeUpdate = api.update.onStateChange((state) => {
    updateState.value = state
  })
  void refreshUpdateState()
})

onBeforeUnmount(() => {
  unsubscribeUpdate?.()
  unsubscribeUpdate = null
})

watch(
  () => props.open,
  (open) => {
    if (!open) return
    error.value = null
    updateRequestError.value = null
    void refreshUpdateState()
    if (props.snapshot === null) return
    Object.assign(draft, {
      materialRoot: props.snapshot.materialRoot,
      exportDir: props.snapshot.exportDir,
      projectDataRoot: props.snapshot.projectDataRoot,
      theme: props.snapshot.theme,
      updateSource: props.snapshot.updateSource,
    })
  },
)

async function pickFolder(field: PathField): Promise<void> {
  if (busy.value) return
  busy.value = true
  error.value = null
  try {
    const path = await api.settings.pickFolder()
    if (path !== null) draft[field] = path
  } catch (cause) {
    error.value = errorMessage(cause, '无法选择文件夹，请重试。')
  } finally {
    busy.value = false
  }
}

function clearPath(field: PathField): void {
  draft[field] = null
}

async function save(): Promise<void> {
  busy.value = true
  error.value = null
  try {
    const snapshot = await api.settings.save({ ...draft })
    emit('saved', snapshot)
  } catch (cause) {
    error.value = errorMessage(cause, '保存设置失败，请检查所选文件夹后重试。')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <ModalDialog :open="open" labelled-by="settings-title" @close="emit('close')">
    <header class="head">
      <h2 id="settings-title" class="title">设置</h2>
      <button type="button" class="icon-button" aria-label="关闭设置" @click="emit('close')">
        <X :size="16" aria-hidden="true" />
      </button>
    </header>

    <div class="body">
      <p v-if="snapshot?.settingsError" class="error" role="alert">
        {{ snapshot.settingsError }}
      </p>

      <section class="section">
        <h3 class="section-title">保存位置</h3>

        <div class="field">
          <div class="field-head">
            <span class="label">素材包文件夹</span>
            <button
              type="button"
              class="text-button"
              :disabled="busy"
              @click="pickFolder('materialRoot')"
            >
              选择…
            </button>
          </div>
          <p class="path" :class="{ muted: draft.materialRoot === null }">
            {{ draft.materialRoot ?? '未选择' }}
          </p>
          <p class="hint">
            请选择直接包含「角色片段 / 角色语音 / 元素动画 / BGM」四个子文件夹的素材包文件夹。
          </p>
        </div>

        <div class="field">
          <div class="field-head">
            <span class="label">项目保存位置</span>
            <span class="field-actions">
              <button
                v-if="draft.projectDataRoot !== null"
                type="button"
                class="text-button"
                :disabled="busy"
                @click="clearPath('projectDataRoot')"
              >
                恢复默认
              </button>
              <button
                type="button"
                class="text-button"
                :disabled="busy"
                @click="pickFolder('projectDataRoot')"
              >
                选择…
              </button>
            </span>
          </div>
          <p class="path" :class="{ muted: draft.projectDataRoot === null }">
            {{
              draft.projectDataRoot ??
              `默认：${snapshot?.effectiveProjectDataRoot ?? '应用默认位置'}`
            }}
          </p>
          <p class="hint">
            更改后，新位置没有项目时会复制现有项目；新位置已有项目时，将直接使用那里的项目。
          </p>
        </div>

        <div class="field">
          <div class="field-head">
            <span class="label">默认导出位置</span>
            <span class="field-actions">
              <button
                v-if="draft.exportDir !== null"
                type="button"
                class="text-button"
                :disabled="busy"
                @click="clearPath('exportDir')"
              >
                恢复默认
              </button>
              <button
                type="button"
                class="text-button"
                :disabled="busy"
                @click="pickFolder('exportDir')"
              >
                选择…
              </button>
            </span>
          </div>
          <p class="path" :class="{ muted: draft.exportDir === null }">
            {{ draft.exportDir ?? '每次导出时询问' }}
          </p>
          <p class="hint">每次导出后会记住上次使用的文件夹。</p>
        </div>
      </section>

      <section class="section">
        <h3 class="section-title">自定义角色与语音</h3>
        <p class="hint">自定义角色由所有项目共用；每个角色包含一段 MP4 片段和一条 MP3 语音。</p>
        <p v-if="customLibrary === null" class="hint">正在加载自定义角色…</p>
        <p v-else-if="!customLibrary.writable" class="error" role="alert">
          自定义角色暂时无法使用，请前往管理页面查看。现有角色不会被改动。
        </p>
        <p v-else class="hint">
          当前 {{ customLibrary.characters.length }} 个角色，{{ customAvailable }} 个可用
          <template v-if="customUnavailable > 0">，{{ customUnavailable }} 个素材不可用</template>
          <template v-if="customLibrary.retiredCharacters.length > 0">
            ，已删除 {{ customLibrary.retiredCharacters.length }} 个
          </template>
          。
        </p>
        <button type="button" class="button" :disabled="busy" @click="emit('open-custom-library')">
          管理自定义角色与语音
        </button>
      </section>

      <section class="section">
        <h3 class="section-title">外观</h3>
        <div class="theme-options" role="radiogroup" aria-label="主题">
          <label v-for="option in THEME_OPTIONS" :key="option.value" class="theme-option">
            <input v-model="draft.theme" type="radio" :value="option.value" :disabled="busy" />
            <span>{{ option.label }}</span>
          </label>
        </div>
      </section>

      <section class="section">
        <h3 class="section-title">关于与更新</h3>
        <div class="update-head">
          <div class="update-current">
            <span class="label">当前版本</span>
            <span class="update-version">v{{ updateState?.currentVersion ?? '—' }}</span>
          </div>
          <button
            v-if="
              updateState !== null &&
              updateState.mode !== 'development' &&
              updateState.phase !== 'downloaded'
            "
            type="button"
            class="button"
            :disabled="updateCheckDisabled"
            @click="checkForUpdates"
          >
            {{ updateState.phase === 'checking' ? '检查中…' : '检查更新' }}
          </button>
        </div>

        <div class="field">
          <span class="label">默认下载来源</span>
          <div class="theme-options" role="radiogroup" aria-label="默认下载来源">
            <label v-for="option in UPDATE_SOURCE_OPTIONS" :key="option.value" class="theme-option">
              <input
                v-model="draft.updateSource"
                type="radio"
                :value="option.value"
                :disabled="busy"
              />
              <span>{{ option.label }}</span>
            </label>
          </div>
          <p class="hint">
            CNB 是国内镜像。每次检查都会同时查询 CNB 和
            GitHub：同一版本优先使用这里选择的来源，首选不可用时自动换用另一个，不会修改此选择。保存后下次检查生效。
          </p>
        </div>

        <p v-if="updateState === null" class="hint">正在获取版本信息…</p>
        <p v-else-if="updateState.mode === 'development'" class="hint">当前版本暂不能检查更新。</p>
        <p v-else-if="updateState.phase === 'idle'" class="hint">
          {{
            updateState.mode === 'portable'
              ? '免安装版可以手动检查新版本，再到下载页面获取新的压缩包。'
              : '手动检查是否有新版本。'
          }}
        </p>
        <p v-else-if="updateState.phase === 'checking'" class="hint" role="status">
          {{ updateState.statusMessage ?? '正在检查更新…' }}
        </p>
        <template v-else-if="updateState.phase === 'up-to-date'">
          <p class="hint" role="status">
            {{ updateState.statusMessage === null ? '已是最新版本。' : '暂未发现可更新版本。' }}
          </p>
          <p v-if="updateState.statusMessage !== null" class="notice" role="status">
            {{ updateState.statusMessage }}
          </p>
        </template>
        <template v-else-if="updateState.phase === 'error'">
          <p class="error" role="alert">{{ updateState.errorMessage }}</p>
          <div class="update-actions">
            <template
              v-if="
                updateState.mode === 'installed' &&
                updateState.errorAction === 'download' &&
                updateState.availableVersion !== null
              "
            >
              <button
                type="button"
                class="button primary"
                :disabled="updateBusy"
                @click="downloadUpdate"
              >
                重试下载
              </button>
              <button
                type="button"
                class="button"
                :disabled="updateCheckDisabled"
                @click="checkForUpdates"
              >
                重新检查
              </button>
            </template>
            <button
              v-else
              type="button"
              class="button primary"
              :disabled="updateCheckDisabled"
              @click="checkForUpdates"
            >
              重新检查
            </button>
          </div>
        </template>
        <div v-else class="update-detail">
          <p class="update-title">
            {{
              updateState.phase === 'downloaded'
                ? `新版本 v${updateState.availableVersion} 已下载`
                : `发现新版本 v${updateState.availableVersion}`
            }}
          </p>
          <p v-if="updateSourceText !== null" class="hint">{{ updateSourceText }}</p>
          <p v-if="updateState.statusMessage !== null" class="notice" role="status">
            {{ updateState.statusMessage }}
          </p>
          <p v-if="updateState.mode === 'portable'" class="hint">
            免安装版请前往下载页面获取新的压缩包。
          </p>
          <template v-if="updateState.phase === 'downloading'">
            <div
              class="progress-track"
              role="progressbar"
              aria-label="下载进度"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-valuenow="updateState.percent ?? 0"
            >
              <div class="progress-fill" :style="{ width: `${updateState.percent ?? 0}%` }" />
            </div>
            <p class="update-meta">
              正在下载 {{ updateState.percent ?? 0 }}%
              <template v-if="updateState.totalBytes !== null">
                · {{ formatBytes(updateState.transferredBytes) }} /
                {{ formatBytes(updateState.totalBytes) }}
              </template>
              <template v-if="updateState.bytesPerSecond !== null">
                · {{ formatBytes(updateState.bytesPerSecond) }}/s
              </template>
            </p>
          </template>
          <div v-if="updateState.releaseNotes !== null" class="release-block">
            <span class="label">更新说明</span>
            <p class="release-notes">{{ updateState.releaseNotes }}</p>
          </div>
          <div class="update-actions">
            <template v-if="updateState.phase === 'available'">
              <button
                v-if="updateState.mode === 'installed'"
                type="button"
                class="button primary"
                :disabled="updateBusy"
                @click="downloadUpdate"
              >
                下载更新
              </button>
              <button v-else type="button" class="button primary" @click="openReleasePage">
                打开下载页面
              </button>
            </template>
            <template v-else-if="updateState.phase === 'downloaded'">
              <button
                type="button"
                class="button primary"
                :disabled="updateInstalling"
                @click="installUpdate"
              >
                {{ updateInstalling ? '正在重启…' : '重启并安装' }}
              </button>
              <span class="hint">应用将退出并自动重启。</span>
            </template>
            <span v-else class="hint">下载完成后即可重启安装。</span>
          </div>
        </div>

        <p v-if="updateRequestError" class="error" role="alert">{{ updateRequestError }}</p>
      </section>

      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </div>

    <footer class="actions">
      <button type="button" class="button" :disabled="busy" @click="emit('close')">取消</button>
      <button type="button" class="button primary" :disabled="busy" @click="save">保存</button>
    </footer>
  </ModalDialog>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-4);
  border-bottom: 1px solid var(--color-border);
}

.title {
  margin: 0;
  font-size: var(--text-title);
  line-height: var(--text-title--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.icon-button {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--color-fg-2);
  cursor: pointer;
}

.icon-button:hover {
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.body {
  min-height: 0;
  overflow: auto;
  padding: var(--spacing-4);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
}

.section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
}

.section-title {
  margin: 0;
  font-size: var(--text-body);
  font-weight: 600;
  color: var(--color-fg-1);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.field-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.label {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.field-actions {
  display: inline-flex;
  gap: var(--spacing-2);
}

.text-button {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
}

.text-button:hover:not(:disabled) {
  color: var(--color-fg-1);
  text-decoration: underline;
}

.text-button:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.path {
  margin: 0;
  padding: var(--spacing-2) var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-family: var(--font-mono);
  font-size: var(--text-caption);
  word-break: break-all;
}

.path.muted {
  color: var(--color-fg-2);
  font-family: var(--font-sans);
}

.hint {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.notice {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-warn);
}

.theme-options {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
}

.theme-option {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-2) var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  color: var(--color-fg-1);
  font-size: var(--text-body);
  cursor: pointer;
}

.theme-option:has(input:checked) {
  border-color: var(--color-fg-1);
  background-color: var(--color-bg-2);
}

.update-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  flex-wrap: wrap;
}

.update-current {
  display: inline-flex;
  align-items: baseline;
  gap: var(--spacing-2);
}

.update-version {
  color: var(--color-fg-1);
  font-family: var(--font-mono);
  font-size: var(--text-body);
}

.update-detail {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
}

.update-title {
  margin: 0;
  color: var(--color-fg-1);
  font-size: var(--text-body);
  font-weight: 600;
}

.release-block {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.release-notes {
  max-height: 140px;
  margin: 0;
  overflow: auto;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
}

.progress-track {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background-color: var(--color-bg-3);
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background-color: var(--color-primary);
  transition: width 120ms linear;
}

.update-meta {
  margin: 0;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.update-actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-err);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-2);
  padding: var(--spacing-3) var(--spacing-4);
  border-top: 1px solid var(--color-border);
}

.button {
  height: 32px;
  padding: 0 var(--spacing-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
  cursor: pointer;
}

.button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.button.primary {
  border-color: transparent;
  background-color: var(--color-primary);
  color: var(--color-on-primary);
}

.button:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}
</style>
