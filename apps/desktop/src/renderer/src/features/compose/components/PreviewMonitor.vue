<script setup lang="ts">
import { computed, ref } from 'vue'
import { Pause, Play, RotateCcw } from 'lucide-vue-next'
import type { TimelineSection } from '@shared/domain/composition'
import { elementClass } from '@renderer/core/ui/elementStyle'
import type { PlaybackState } from '../composables/usePlaybackClock'
import { formatSeconds } from '../model/format'

const props = defineProps<{
  wallSize: { width: number; height: number }
  frameSize: { width: number; height: number }
  previewSection: TimelineSection | null
  playbackState: PlaybackState
  monitorBusy: boolean
  monitorError: string | null
  playing: boolean
  playheadSeconds: number
  durationSeconds: number
}>()

const emit = defineEmits<{
  'toggle-playback': []
  'reset-playhead': []
}>()

const canvas = ref<HTMLCanvasElement | null>(null)
const playbackReady = computed(() => props.playbackState === 'ready')
const playbackHint = computed(() => {
  if (props.playbackState === 'busy') return '音频准备中，暂不能播放'
  if (props.playbackState === 'error') return '音频准备失败，暂不能播放'
  if (props.playbackState === 'idle') return '音频尚未就绪，暂不能播放'
  return ''
})

function togglePlayback(): void {
  emit('toggle-playback')
}

function resetPlayhead(): void {
  emit('reset-playhead')
}

defineExpose({ canvas })
</script>

<template>
  <div class="monitor" aria-label="画面预览">
    <div class="monitor-frame">
      <div class="monitor-bar">
        <span>画面预览</span>
        <span class="monitor-size">
          画面 {{ wallSize.width }}×{{ wallSize.height }}
          <template v-if="frameSize.height !== wallSize.height">
            · 成片 {{ frameSize.width }}×{{ frameSize.height }}
          </template>
        </span>
      </div>
      <div class="screen" :class="previewSection ? elementClass(previewSection.element) : ''">
        <canvas ref="canvas" class="screen-canvas" aria-label="预览画面"></canvas>
      </div>

      <div class="transport" role="group" aria-label="播放控制">
        <div class="transport-start">
          <div class="timecode">
            <strong>{{ formatSeconds(playheadSeconds) }}</strong>
            <span>/ {{ formatSeconds(durationSeconds) }}</span>
          </div>
          <button
            type="button"
            class="icon-button transport-button"
            aria-label="回到起点"
            title="回到起点（Home）"
            @click="resetPlayhead"
          >
            <RotateCcw :size="15" aria-hidden="true" />
          </button>
        </div>
        <button
          type="button"
          class="icon-button transport-button transport-play"
          :disabled="!playbackReady"
          :aria-label="playing ? '暂停' : '播放'"
          :title="playing ? '暂停（空格）' : playbackReady ? '播放（空格）' : playbackHint"
          @click="togglePlayback"
        >
          <Pause v-if="playing" :size="16" aria-hidden="true" />
          <Play v-else :size="16" aria-hidden="true" />
        </button>
        <div class="transport-end">
          <span
            v-if="monitorError"
            class="transport-hint is-error"
            role="alert"
            :title="monitorError"
          >
            {{ monitorError }}
          </span>
          <span
            v-else-if="playbackState !== 'ready'"
            class="transport-hint"
            :class="{ 'is-error': playbackState === 'error' }"
            role="status"
            :title="playbackHint"
          >
            {{ playbackHint }}
          </span>
          <span v-else-if="monitorBusy" class="transport-hint" role="status">正在加载画面…</span>
          <span v-else class="transport-hint">空格播放 / 暂停 · 方向键逐帧</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.monitor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
  flex: 1 1 0;
  min-height: 240px;
}

.monitor-frame {
  display: flex;
  min-height: 0;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background: var(--color-bg-1);
}

.monitor-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
  padding: 5px 8px;
  border-bottom: 1px solid var(--color-border-subtle);
  background: var(--color-bg-1);
  color: var(--color-fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.monitor-size {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.screen {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  min-height: 170px;
  width: 100%;
  padding: 0;
  overflow: hidden;
  background-color: var(--color-bg-0);
  background-image:
    linear-gradient(45deg, var(--color-bg-1) 25%, transparent 25%),
    linear-gradient(-45deg, var(--color-bg-1) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--color-bg-1) 75%),
    linear-gradient(-45deg, transparent 75%, var(--color-bg-1) 75%);
  background-position:
    0 0,
    0 8px,
    8px -8px,
    -8px 0;
  background-size: 16px 16px;
}

.screen-canvas {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: 100%;
  box-shadow: 0 0 0 1px var(--color-border-subtle);
}

.transport {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: var(--spacing-2);
  flex: none;
  min-height: 42px;
  padding: 5px 8px;
  border-top: 1px solid var(--color-border-subtle);
  background: var(--color-bg-0);
}

.transport-start {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: var(--spacing-1);
}

.transport-end {
  display: flex;
  min-width: 0;
  justify-content: flex-end;
}

.transport-hint {
  overflow: hidden;
  color: var(--color-fg-2);
  font-family: var(--font-mono);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transport-hint.is-error {
  color: var(--color-err);
}

.transport-button {
  border-color: var(--color-border-strong);
}

.transport-play {
  width: var(--control-height-md);
  height: var(--control-height-md);
  border-color: var(--color-primary);
  background-color: var(--color-primary);
  color: var(--color-on-primary);
}

.transport-play:hover:not(:disabled) {
  border-color: var(--color-primary-hover);
  background-color: var(--color-primary-hover);
  color: var(--color-on-primary);
}

.transport-play:disabled {
  border-color: var(--color-border-subtle);
  background-color: var(--color-bg-2);
  color: var(--color-fg-disabled);
}

.timecode {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  padding: 0 var(--spacing-1);
  color: var(--color-fg-2);
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.timecode strong {
  color: var(--color-fg-1);
  font-size: 13px;
  font-weight: 500;
}
</style>
