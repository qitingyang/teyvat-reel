<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Download } from 'lucide-vue-next'
import { errorMessage } from '@renderer/app/errors'
import type { Timeline } from '@shared/domain/composition'
import type { ProgressBarPlacement } from '@shared/domain/progress-bar'
import type { ExportSettings } from '@shared/domain/export-rules'
import type { NormalizeResult } from '@renderer/core/audio/mix'
import { api } from '@renderer/platform/api'
import { FRAME_RATES, BITRATE_PRESETS, RESOLUTION_PRESETS } from '@shared/domain/export-rules'
import { resolveExportVideo, runExport, type ExportProgress } from './run'
import type { BitratePreset, FrameRate, ResolutionPreset } from '@shared/domain/export-rules'
import { isVideoEncoderConfigSupported } from './video-encoder'

const props = withDefaults(
  defineProps<{
    timeline: Timeline
    audio: NormalizeResult | null
    audioBusy?: boolean
    audioError?: string | null
    audioProgress?: { done: number; total: number }
    primary?: boolean
    settingsBusy?: boolean
    progressBarPlacement: ProgressBarPlacement
    exportSettings: ExportSettings
  }>(),
  {
    audioBusy: false,
    audioError: null,
    audioProgress: () => ({ done: 0, total: 0 }),
    primary: false,
    settingsBusy: false,
  },
)
const emit = defineEmits<{
  'prepare-audio': []
  'exporting-change': [active: boolean]
  'progress-bar-change': [placement: ProgressBarPlacement]
  'export-settings-change': [settings: ExportSettings]
}>()

const progressBarOptions: ReadonlyArray<{ value: ProgressBarPlacement; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: 'top', label: '顶部' },
  { value: 'bottom', label: '底部' },
]

const resolution = ref<ResolutionPreset>(props.exportSettings.resolution)
const frameRate = ref<FrameRate>(props.exportSettings.frameRate)
const bitratePreset = ref<BitratePreset>(props.exportSettings.bitratePreset)

watch(
  () => props.exportSettings,
  (settings) => {
    if (resolution.value !== settings.resolution) resolution.value = settings.resolution
    if (frameRate.value !== settings.frameRate) frameRate.value = settings.frameRate
    if (bitratePreset.value !== settings.bitratePreset) bitratePreset.value = settings.bitratePreset
  },
)

watch([resolution, frameRate, bitratePreset], ([nextResolution, nextFrameRate, nextBitrate]) => {
  const current = props.exportSettings
  if (
    current.resolution === nextResolution &&
    current.frameRate === nextFrameRate &&
    current.bitratePreset === nextBitrate
  ) {
    return
  }
  emit('export-settings-change', {
    resolution: nextResolution,
    frameRate: nextFrameRate,
    bitratePreset: nextBitrate,
  })
})
const video = computed(() =>
  resolveExportVideo(props.timeline, {
    resolution: resolution.value,
    frameRate: frameRate.value,
    bitratePreset: bitratePreset.value,
    progressBarPlacement: props.progressBarPlacement,
  }),
)
const starting = ref(false)
const running = ref(false)
const locked = computed(() => starting.value || running.value)
const saving = computed(() => props.settingsBusy)
const placementLocked = computed(() => locked.value || saving.value)
const targetPath = ref<string | null>(null)
const error = ref<string | null>(null)
const progress = ref<ExportProgress | null>(null)
const elapsed = ref<number | null>(null)
type EncoderSupport = 'checking' | 'supported' | 'unsupported'
const encoderSupport = ref<EncoderSupport>('checking')

let controller: AbortController | null = null
let disposed = false
let exporting = false
let encoderSupportRequest = 0

watch(
  video,
  async (current) => {
    const request = ++encoderSupportRequest
    encoderSupport.value = 'checking'
    const supported = await isVideoEncoderConfigSupported(current)
    if (disposed || request !== encoderSupportRequest) return
    encoderSupport.value = supported ? 'supported' : 'unsupported'
  },
  { immediate: true },
)

const ready = computed(() => props.audio !== null && !props.audioBusy && props.audioError === null)
const audioPercent = computed(() =>
  props.audioProgress.total === 0
    ? 0
    : Math.round((props.audioProgress.done / props.audioProgress.total) * 100),
)

const label = computed(() => {
  const current = progress.value
  if (current === null) return ''
  if (current.phase === 'thumbnails') return `准备名片 ${current.done} / ${current.total}`
  if (current.phase === 'audio') return `处理音频 ${current.done} / ${current.total}`
  if (current.phase === 'finalizing') return '正在完成导出…'
  return `生成画面 ${current.done} / ${current.total}`
})

const ratio = computed(() => {
  const current = progress.value
  if (current === null || current.total === 0) return 0
  return Math.min(1, current.done / current.total)
})

const percent = computed(() => Math.round(ratio.value * 100))

function reset(): void {
  targetPath.value = null
  progress.value = null
  error.value = null
  elapsed.value = null
}

function announceExporting(active: boolean): void {
  if (exporting === active) return
  exporting = active
  emit('exporting-change', active)
}

async function start(): Promise<void> {
  const audio = props.audio
  if (
    locked.value ||
    saving.value ||
    !ready.value ||
    encoderSupport.value !== 'supported' ||
    audio === null
  ) {
    return
  }
  starting.value = true
  announceExporting(true)
  let started = false

  try {
    const path = await api.export.begin()
    if (path === null) return
    if (disposed) {
      await api.export.cancel().catch(() => undefined)
      return
    }
    reset()
    targetPath.value = path
    started = true
    running.value = true
    const activeController = new AbortController()
    controller = activeController
    const startedAt = performance.now()

    const result = await runExport({
      timeline: props.timeline,
      audio: audio.buffer,
      video: video.value,
      write: (chunk) => api.export.append(chunk),
      onProgress: (value) => {
        progress.value = value
      },
      signal: activeController.signal,
    })
    if (disposed || activeController.signal.aborted) throw new Error('导出已取消')
    await api.export.end()
    elapsed.value = (performance.now() - startedAt) / 1000
    progress.value = { phase: 'video', done: result.frames, total: result.frames }
  } catch (cause) {
    reset()
    error.value = errorMessage(cause, '导出过程中出现问题，请重试。')
    if (started) {
      await api.export.cancel().catch(() => undefined)
    }
  } finally {
    running.value = false
    starting.value = false
    controller = null
    announceExporting(false)
  }
}

function cancel(): void {
  if (running.value) controller?.abort()
}

onBeforeUnmount(() => {
  disposed = true
  controller?.abort()
  announceExporting(false)
})

type PanelTone = 'ok' | 'busy' | 'error' | 'idle'

const status = computed<{ label: string; tone: PanelTone }>(() => {
  if (starting.value) return { label: '准备导出', tone: 'busy' }
  if (running.value) return { label: '导出中', tone: 'busy' }
  if (saving.value) return { label: '保存中', tone: 'busy' }
  if (error.value) return { label: '导出失败', tone: 'error' }
  if (props.audioBusy) return { label: '准备音频', tone: 'busy' }
  if (props.audioError) return { label: '音频准备失败', tone: 'error' }
  if (elapsed.value !== null) return { label: '已完成', tone: 'ok' }
  if (encoderSupport.value === 'unsupported') return { label: '规格不支持', tone: 'error' }
  if (!ready.value) return { label: '等待音频', tone: 'idle' }
  if (encoderSupport.value === 'checking') return { label: '检查规格', tone: 'busy' }
  return { label: '已就绪', tone: 'ok' }
})

const audioState = computed<{ label: string; tone: PanelTone }>(() => {
  if (props.audioBusy) return { label: '准备中', tone: 'busy' }
  if (props.audioError) return { label: '准备失败', tone: 'error' }
  if (!ready.value) return { label: '等待准备', tone: 'idle' }
  return { label: '已就绪', tone: 'ok' }
})

const totalBatches = computed(() =>
  props.timeline.sections.reduce((total, section) => total + section.batches.length, 0),
)
const totalFramesLabel = computed(() =>
  Math.round(props.timeline.totalDuration * video.value.fps).toLocaleString('zh-CN'),
)
const durationLabel = computed(() => formatDuration(props.timeline.totalDuration))
const travelerCount = computed(() => props.timeline.opening?.cells.length ?? 0)
const openingLabel = computed(() =>
  props.timeline.opening === null ? '—' : formatDuration(props.timeline.opening.duration),
)

const resultVisible = computed(
  () =>
    label.value !== '' ||
    targetPath.value !== null ||
    elapsed.value !== null ||
    error.value !== null,
)

const resultTitle = computed(() => {
  if (error.value) return '导出失败'
  if (starting.value || running.value) return '正在导出'
  if (elapsed.value !== null) return '导出完成'
  return '导出进度'
})

const actionHint = computed(() => {
  if (starting.value) return '请在系统窗口中选择保存位置。'
  if (running.value) return '导出期间请保持窗口开启，可随时取消。'
  if (saving.value) return '正在保存项目，请稍候再导出。'
  if (encoderSupport.value === 'checking') return '正在检查当前设备的编码支持。'
  if (encoderSupport.value === 'unsupported') {
    return '当前设备不支持所选规格，请降低分辨率或帧率。'
  }
  return ''
})

function formatDuration(seconds: number): string {
  const totalSeconds = Math.max(0, Math.round(seconds))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const rest = totalSeconds % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
  }
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

function bitrateLabel(value: number): string {
  return `${(value / 1_000_000).toFixed(1)} Mbps`
}
</script>

<template>
  <section class="export-panel">
    <header class="panel-head">
      <span class="head-icon" aria-hidden="true">
        <Download :size="18" />
      </span>
      <div class="head-copy">
        <h2 class="section-title">导出</h2>
        <p class="head-sub">MP4 · H.264 + AAC</p>
      </div>
      <span class="status-chip" :class="`is-${status.tone}`">
        <span class="status-dot" aria-hidden="true"></span>
        {{ status.label }}
      </span>
    </header>

    <section class="card" aria-label="成片概览">
      <header class="card-head">
        <h3 class="card-title">成片概览</h3>
      </header>
      <dl class="metric-grid">
        <div class="metric">
          <dt>总时长</dt>
          <dd>{{ durationLabel }}</dd>
        </div>
        <div class="metric">
          <dt>总帧数</dt>
          <dd>{{ totalFramesLabel }}</dd>
        </div>
        <div class="metric">
          <dt>旅行者人数</dt>
          <dd>{{ travelerCount }}</dd>
        </div>
        <div class="metric">
          <dt>元素段落</dt>
          <dd>{{ timeline.sections.length }}</dd>
        </div>
        <div class="metric">
          <dt>角色批次</dt>
          <dd>{{ totalBatches }}</dd>
        </div>
        <div class="metric">
          <dt>开场时长</dt>
          <dd>{{ openingLabel }}</dd>
        </div>
      </dl>
    </section>

    <section class="card" aria-label="导出设置">
      <header class="card-head">
        <h3 class="card-title">导出设置</h3>
        <span class="card-note">{{ locked ? '已锁定' : '导出时锁定' }}</span>
      </header>
      <div class="fields">
        <label class="field">
          <span class="field-label">分辨率</span>
          <select v-model="resolution" class="select" :disabled="locked">
            <option v-for="preset in RESOLUTION_PRESETS" :key="preset.id" :value="preset.id">
              {{ preset.label }}
            </option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">帧率</span>
          <select v-model.number="frameRate" class="select" :disabled="locked">
            <option v-for="rate in FRAME_RATES" :key="rate" :value="rate">{{ rate }} fps</option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">视频码率</span>
          <select v-model="bitratePreset" class="select" :disabled="locked">
            <option v-for="preset in BITRATE_PRESETS" :key="preset.id" :value="preset.id">
              {{ preset.label }}
            </option>
          </select>
        </label>
      </div>
    </section>

    <section class="card" aria-label="分段进度条">
      <header class="card-head">
        <h3 class="card-title">分段进度条</h3>
        <span class="card-note">{{ placementLocked ? '已锁定' : '按需开启' }}</span>
      </header>
      <fieldset class="placement-field">
        <legend class="visually-hidden">进度条位置</legend>
        <div class="placement-options">
          <label
            v-for="option in progressBarOptions"
            :key="option.value"
            class="placement-option"
            :class="{ selected: progressBarPlacement === option.value }"
          >
            <input
              type="radio"
              name="progress-bar-placement"
              :value="option.value"
              :checked="progressBarPlacement === option.value"
              :disabled="placementLocked"
              @change="emit('progress-bar-change', option.value)"
            />
            <span>{{ option.label }}</span>
          </label>
        </div>
      </fieldset>
      <p class="placement-hint">选择进度条的显示位置。</p>
    </section>

    <section class="card" aria-label="输出规格">
      <header class="card-head">
        <h3 class="card-title">输出规格</h3>
        <span class="card-note">随设置更新</span>
      </header>
      <dl class="spec-grid">
        <div class="spec">
          <dt>原画面</dt>
          <dd>{{ video.contentWidth }} × {{ video.contentHeight }}</dd>
        </div>
        <div v-if="progressBarPlacement !== 'off'" class="spec">
          <dt>成片尺寸</dt>
          <dd>{{ video.width }} × {{ video.height }}</dd>
        </div>
        <div class="spec">
          <dt>单格尺寸</dt>
          <dd>{{ video.cellWidth }} × {{ video.cellHeight }}</dd>
        </div>
        <div class="spec">
          <dt>视频编码</dt>
          <dd>H.264 High {{ video.level }}</dd>
        </div>
        <div class="spec">
          <dt>帧率</dt>
          <dd>{{ video.fps }} fps</dd>
        </div>
        <div class="spec">
          <dt>视频码率</dt>
          <dd>{{ bitrateLabel(video.bitrate) }}</dd>
        </div>
        <div class="spec">
          <dt>音频</dt>
          <dd>AAC 48 kHz 立体声</dd>
        </div>
      </dl>
    </section>

    <section class="card" aria-label="音频状态">
      <header class="card-head">
        <h3 class="card-title">音频</h3>
        <span class="state-chip" :class="`is-${audioState.tone}`">
          <span class="status-dot" aria-hidden="true"></span>
          {{ audioState.label }}
        </span>
      </header>
      <template v-if="audioBusy">
        <div class="progress-line">
          <span class="meta" aria-live="polite">
            准备音频 {{ audioProgress.done }} / {{ audioProgress.total }}
          </span>
          <span class="meta mono">{{ audioPercent }}%</span>
        </div>
        <div
          role="progressbar"
          aria-label="音频准备进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="audioPercent"
          class="progress-track"
        >
          <div class="progress-fill" :style="{ width: audioPercent + '%' }"></div>
        </div>
      </template>
      <div v-else-if="audioError" class="audio-error" role="alert">
        <span>{{ audioError }}</span>
        <button type="button" class="text-button retry" @click="emit('prepare-audio')">重试</button>
      </div>
      <p v-else-if="!ready" class="meta">时间线变化后会自动准备音频。</p>
    </section>

    <section
      v-if="resultVisible"
      class="card result-card"
      :class="{ 'has-error': error }"
      aria-label="导出进度"
    >
      <header class="card-head">
        <h3 class="card-title">{{ resultTitle }}</h3>
        <span v-if="label" class="result-percent mono">{{ percent }}%</span>
      </header>
      <template v-if="label">
        <p class="meta" aria-live="polite">{{ label }}</p>
        <div
          role="progressbar"
          aria-label="导出进度"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="percent"
          class="progress-track"
        >
          <div class="progress-fill" :style="{ width: percent + '%' }"></div>
        </div>
      </template>
      <div v-if="targetPath && !error" class="path-block">
        <span class="result-label">保存位置</span>
        <span class="path">{{ targetPath }}</span>
      </div>
      <p v-if="elapsed !== null" class="result-meta">耗时 {{ elapsed.toFixed(1) }} 秒</p>
      <p v-if="error" class="error-row" role="alert">
        <span class="error-dot" aria-hidden="true"></span>
        <span>{{ error }}</span>
      </p>
    </section>

    <footer class="footer">
      <div class="action-row">
        <button
          type="button"
          class="btn export-action"
          :class="primary ? 'btn-primary' : ''"
          :disabled="!ready || locked || saving || encoderSupport !== 'supported'"
          @click="start"
        >
          {{ starting ? '准备导出…' : running ? '导出中…' : '选择保存位置并导出' }}
        </button>
        <button v-if="running" type="button" class="btn cancel-action" @click="cancel">取消</button>
      </div>
      <p v-if="actionHint" class="action-hint">{{ actionHint }}</p>
    </footer>
  </section>
</template>

<style scoped>
.export-panel {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  gap: 0;
  padding: var(--spacing-4);
}

.panel-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding-bottom: var(--spacing-3);
  border-bottom: 1px solid var(--color-border-subtle);
}

.head-icon {
  display: inline-flex;
  width: var(--control-height-md);
  height: var(--control-height-md);
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.head-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.section-title {
  margin: 0;
  font-size: var(--text-heading);
  line-height: 1.3;
  font-weight: 600;
  color: var(--color-fg-1);
}

.head-sub {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.status-chip,
.state-chip {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border: 1px solid var(--color-border-subtle);
  border-radius: 999px;
  background-color: color-mix(in srgb, var(--color-bg-2) 70%, transparent);
  color: var(--color-fg-1);
  font-size: var(--text-caption);
  line-height: 1.4;
  white-space: nowrap;
}

.state-chip {
  padding: 1px 7px;
}

.status-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background-color: var(--color-fg-3);
}

.is-ok .status-dot {
  background-color: var(--color-ok);
}

.is-busy .status-dot {
  background-color: var(--color-warn);
}

.is-error .status-dot {
  background-color: var(--color-err);
}

.is-idle .status-dot {
  background-color: var(--color-fg-3);
}

.card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-3) 0;
  border: 0;
  border-radius: 0;
  background-color: transparent;
}

.card + .card {
  border-top: 1px solid var(--color-border-subtle);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.card-title {
  margin: 0;
  font-size: var(--text-body);
  line-height: 1.4;
  font-weight: 600;
  color: var(--color-fg-1);
}

.card-note {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
  white-space: nowrap;
}

.metric-grid,
.spec-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin: 0;
}

.metric-grid {
  gap: 0 var(--spacing-3);
}

.metric {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 0;
  border-bottom: 1px solid var(--color-border-subtle);
}

.metric dt,
.spec dt {
  font-size: var(--text-caption);
  line-height: 1.3;
  color: var(--color-fg-2);
}

.metric dd {
  margin: 0;
  font-size: var(--text-body);
  line-height: 1.35;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-fg-1);
}

.spec-grid {
  gap: 10px var(--spacing-3);
}

.spec {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.spec dd {
  margin: 0;
  overflow: hidden;
  font-size: var(--text-caption);
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  color: var(--color-fg-1);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fields {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.placement-field {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.placement-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-0);
}

.placement-option {
  position: relative;
  display: flex;
  min-height: 30px;
  align-items: center;
  justify-content: center;
  border-radius: 2px;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
}

.placement-option input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}

.placement-option.selected {
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 600;
}

.placement-option:has(input:focus-visible) {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.placement-option:has(input:disabled) {
  opacity: 0.5;
  cursor: not-allowed;
}

.placement-hint {
  margin: 0;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  line-height: 1.5;
}

.field {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-3);
}

.field-label {
  width: 60px;
  flex: none;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.select {
  flex: 1;
  font-size: var(--text-caption);
}

.meta {
  margin: 0;
  font-size: var(--text-caption);
  line-height: 1.45;
  color: var(--color-fg-2);
}

.mono {
  font-family: var(--font-mono);
}

.audio-error {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-2);
  font-size: var(--text-caption);
  line-height: 1.5;
  color: var(--color-fg-1);
  overflow-wrap: anywhere;
}

.retry {
  flex: none;
  color: var(--color-primary);
}

.progress-line {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.progress-track {
  width: 100%;
  height: 8px;
  overflow: hidden;
  border-radius: 999px;
  background-color: var(--color-bg-3);
}

.progress-fill {
  height: 100%;
  border-radius: inherit;
  background-color: var(--color-fg-2);
  transition: width var(--duration-fast) var(--ease-standard);
}

.result-card .progress-fill {
  background-color: var(--color-fg-1);
}

.result-card.has-error {
  border-top-color: color-mix(in srgb, var(--color-err) 45%, transparent);
}

.result-percent {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.path-block {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.result-label {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.path {
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  font-size: var(--text-caption);
  line-height: 1.45;
  color: var(--color-fg-1);
}

.result-meta {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.error-row {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-2);
  margin: 0;
  font-size: var(--text-caption);
  line-height: 1.5;
  color: var(--color-fg-1);
  overflow-wrap: anywhere;
}

.error-dot {
  width: 8px;
  height: 8px;
  flex: none;
  margin-top: 5px;
  border-radius: 50%;
  background-color: var(--color-err);
}

.footer {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  margin-top: auto;
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--color-border-subtle);
}

.action-row {
  display: flex;
  gap: var(--spacing-2);
}

.export-action {
  min-width: 0;
  flex: 2;
  height: var(--control-height-lg);
  padding: 0 var(--spacing-3);
  border-radius: var(--radius-md);
}

.cancel-action {
  flex: none;
  height: var(--control-height-lg);
  padding: 0 var(--spacing-3);
  border-radius: var(--radius-md);
}

.action-hint {
  margin: 0;
  text-align: center;
  font-size: var(--text-caption);
  line-height: 1.45;
  color: var(--color-fg-2);
}
</style>
