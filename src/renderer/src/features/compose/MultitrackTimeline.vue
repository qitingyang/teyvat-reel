<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-vue-next'
import type { Timeline } from '@shared/domain/composition'
import type { ProgressBarPlacement } from '@shared/domain/progress-bar'
import type { NormalizeResult } from '@renderer/core/audio/mix'
import { envelopeToBars, envelopeToLoopingBars } from '@renderer/core/audio/peaks'
import type { BgmSelection } from '@renderer/core/audio/tracks'
import PreviewMonitor from './components/PreviewMonitor.vue'
import TimelineRuler from './components/TimelineRuler.vue'
import TimelineToolbar from './components/TimelineToolbar.vue'
import TimelineTrackRow from './components/TimelineTrackRow.vue'
import { usePlaybackClock } from './composables/usePlaybackClock'
import { usePreviewMonitor } from './composables/usePreviewMonitor'
import { useTimelineViewport } from './composables/useTimelineViewport'
import type { PreviewQualityScale } from './model/preview-quality'
import { buildTrackDefinitions } from './model/track-definitions'
import { buildTrackItems, type TrackItem } from './model/track-items'

const props = withDefaults(
  defineProps<{
    timeline: Timeline
    timelineRevision?: number
    active?: boolean
    bgm?: BgmSelection | null
    audio?: NormalizeResult | null
    audioBusy?: boolean
    audioError?: string | null
    progressBarPlacement?: ProgressBarPlacement
    busy?: boolean
  }>(),
  {
    timelineRevision: 0,
    active: true,
    bgm: null,
    audio: null,
    audioBusy: false,
    audioError: null,
    progressBarPlacement: 'off',
    busy: false,
  },
)
const emit = defineEmits<{
  'gap-change': [gap: number]
}>()

const WAVE_MIN_BARS = 3
const WAVE_MAX_BARS = 4096
const WAVE_BAR_WIDTH = 3

const sourceTimeline = computed(() => props.timeline)
const durationSeconds = computed(() => sourceTimeline.value.totalDuration)
const trackItems = computed<TrackItem[]>(() => buildTrackItems(sourceTimeline.value, props.bgm))
const playheadSeconds = ref(0)
const previewQuality = ref<PreviewQualityScale>(2)
const previewMonitorRef = ref<InstanceType<typeof PreviewMonitor> | null>(null)
const previewCanvas = computed(() => previewMonitorRef.value?.canvas ?? null)
const trackViewportRef = useTemplateRef<HTMLDivElement>('trackViewportRef')
const audio = computed(() => props.audio)
const audioBusy = computed(() => props.audioBusy)
const audioError = computed(() => props.audioError)

const playback = usePlaybackClock({
  audio,
  audioBusy,
  audioError,
  durationSeconds,
  playheadSeconds,
  followPlayhead: () => viewport.followPlayhead(),
})
const { playing, playbackState, togglePlayback, stopPlayback, resetPlayhead } = playback

const viewport = useTimelineViewport({
  trackViewportRef,
  playheadSeconds,
  durationSeconds,
  trackItems,
  playback,
})
const {
  pixelsPerSecond,
  scrubbing,
  timelineWidth,
  rulerBodyWidth,
  rulerTicks,
  gridStep,
  playheadLeft,
  beginSeek,
  moveSeek,
  endSeek,
  cancelSeek,
  zoom,
  fitTimeline,
  onWheel,
  onKeydown,
} = viewport

const {
  wallSize,
  frameSize,
  previewSection,
  headStatus,
  headMeta,
  monitorBusy,
  monitorError,
  refresh: refreshMonitor,
  clearMonitorFrames,
} = usePreviewMonitor({
  timeline: sourceTimeline,
  timelineRevision: computed(() => props.timelineRevision),
  playheadSeconds,
  previewQuality,
  progressBarPlacement: computed(() => props.progressBarPlacement),
  canvas: previewCanvas,
})

const audioBars = computed<Map<string, number[]>>(() => {
  const bars = new Map<string, number[]>()
  const envelopes = props.audio?.envelopes
  if (envelopes === undefined) return bars

  for (const item of trackItems.value) {
    if (item.kind !== 'audio' && item.kind !== 'bgm') continue
    if (item.sourceKey === null) continue
    const envelope = envelopes.get(item.sourceKey)
    if (envelope === undefined) continue

    const width = Math.max(6, Math.round(item.duration * pixelsPerSecond.value) - 2)
    const count = Math.max(
      WAVE_MIN_BARS,
      Math.min(WAVE_MAX_BARS, Math.floor(width / WAVE_BAR_WIDTH)),
    )
    bars.set(
      item.key,
      item.kind === 'bgm'
        ? envelopeToLoopingBars(envelope, count, item.duration)
        : envelopeToBars(envelope, count),
    )
  }
  return bars
})

const tracks = computed(() =>
  buildTrackDefinitions({
    hasAudio: props.audio !== null,
    audioBusy: props.audioBusy,
    audioError: audioError.value,
    hasBgm: props.bgm !== null,
  }),
)

watch(
  () => props.timeline,
  async () => {
    stopPlayback()
    playheadSeconds.value = 0
    clearMonitorFrames()
    await nextTick()
    refreshMonitor()
  },
)

watch(
  () => props.active,
  (active) => {
    if (!active) {
      stopPlayback()
      return
    }
    refreshMonitor()
  },
)
</script>

<template>
  <section class="multitrack" :class="{ dense: pixelsPerSecond < 12 }" aria-label="多轨时间线">
    <TimelineToolbar
      v-model:quality="previewQuality"
      :head-status="headStatus"
      :head-meta="headMeta"
      :gap="sourceTimeline.gap"
      :busy="busy"
      @gap-change="emit('gap-change', $event)"
    />

    <PreviewMonitor
      ref="previewMonitorRef"
      :wall-size="wallSize"
      :frame-size="frameSize"
      :preview-section="previewSection"
      :playback-state="playbackState"
      :monitor-busy="monitorBusy"
      :monitor-error="monitorError"
      :playing="playing"
      :playhead-seconds="playheadSeconds"
      :duration-seconds="durationSeconds"
      @toggle-playback="togglePlayback"
      @reset-playhead="resetPlayhead"
    />

    <div
      ref="trackViewportRef"
      class="viewport"
      :class="{ scrubbing }"
      tabindex="0"
      aria-label="多轨时间线，空格播放或暂停，方向键逐帧移动"
      title="Ctrl/Alt + 滚轮缩放时间轴"
      @keydown="onKeydown"
      @wheel="onWheel"
      @pointermove="moveSeek"
      @pointerup="endSeek"
      @pointercancel="cancelSeek"
    >
      <div class="canvas" :style="{ width: `${timelineWidth}px` }">
        <TimelineRuler
          :width="rulerBodyWidth"
          :ticks="rulerTicks"
          :pixels-per-second="pixelsPerSecond"
          :playhead-seconds="playheadSeconds"
          @seek-start="beginSeek"
        >
          <template #controls>
            <div class="zoom-controls" role="group" aria-label="时间线缩放">
              <button
                type="button"
                class="icon-button"
                aria-label="缩小时间线"
                title="缩小"
                @click="zoom(-8)"
              >
                <ZoomOut :size="14" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="icon-button"
                aria-label="时间线适配宽度"
                title="适配宽度"
                @click="fitTimeline"
              >
                <Maximize2 :size="13" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="icon-button"
                aria-label="放大时间线"
                title="放大"
                @click="zoom(8)"
              >
                <ZoomIn :size="14" aria-hidden="true" />
              </button>
            </div>
          </template>
        </TimelineRuler>

        <div class="tracks">
          <TimelineTrackRow
            v-for="track in tracks"
            :key="track.kind"
            :track="track"
            :items="trackItems"
            :pixels-per-second="pixelsPerSecond"
            :playhead-seconds="playheadSeconds"
            :audio-bars="audioBars"
            :grid-step="gridStep"
            @seek-start="beginSeek"
          />

          <div class="playhead" :style="{ left: playheadLeft }" aria-hidden="true"></div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.multitrack {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 0;
  flex-direction: column;
  gap: var(--spacing-2);
  overflow: hidden;
  isolation: isolate;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  background: var(--color-bg-1);
  padding: var(--spacing-3);
}

.viewport {
  position: relative;
  flex: 0 1 auto;
  min-height: 150px;
  padding-bottom: 16px;
  overflow: auto;
  isolation: isolate;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-0);
}

.viewport.scrubbing {
  cursor: grabbing;
}

.viewport.scrubbing :deep(.ruler),
.viewport.scrubbing :deep(.track-body) {
  cursor: grabbing;
}

.canvas {
  position: relative;
  min-width: 100%;
}

.tracks {
  position: relative;
  z-index: 1;
}

.zoom-controls {
  display: flex;
  align-items: center;
  gap: 2px;
}

.multitrack.dense :deep(.clip-label),
.multitrack.dense :deep(.intro-body) {
  display: none;
}

.playhead {
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 2;
  width: 2px;
  background: var(--color-fg-1);
  pointer-events: none;
}
</style>
