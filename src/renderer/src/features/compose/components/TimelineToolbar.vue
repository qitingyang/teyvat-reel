<script setup lang="ts">
import { Maximize2, SlidersHorizontal, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { MAX_GAP, MIN_GAP, clampGap } from '@shared/domain/composition'
import { PREVIEW_QUALITY_SCALES, type PreviewQualityScale } from '../model/preview-quality'

const props = defineProps<{
  headStatus: string
  headMeta: string[]
  gap: number
  busy: boolean
  quality: PreviewQualityScale
}>()

const emit = defineEmits<{
  'update:quality': [quality: PreviewQualityScale]
  'gap-change': [gap: number]
  zoom: [change: number]
  fit: []
  edit: []
}>()

const previewQualityOptions = PREVIEW_QUALITY_SCALES.map((value) => ({
  value,
  label: `${Math.round(value * 100)}%`,
}))

function onGapInput(event: Event): void {
  if (props.busy) return
  const target = event.target as HTMLInputElement
  const gap = clampGap(Number(target.value))
  if (gap !== props.gap) emit('gap-change', gap)
}

function onQualityChange(event: Event): void {
  const target = event.target as HTMLSelectElement
  const value = PREVIEW_QUALITY_SCALES.find((scale) => scale === Number(target.value))
  if (value !== undefined) emit('update:quality', value)
}
</script>

<template>
  <header class="head">
    <div class="head-status" aria-live="polite">
      <span class="status-dot" aria-hidden="true"></span>
      <span class="status-now">{{ headStatus }}</span>
      <template v-if="headMeta.length > 0">
        <span class="status-divider" aria-hidden="true"></span>
        <span v-for="item in headMeta" :key="item" class="status-chip">{{ item }}</span>
      </template>
    </div>

    <div class="controls">
      <label class="gap-control" title="格子间距，0 表示无缝">
        <span>间距</span>
        <input
          type="range"
          :min="MIN_GAP"
          :max="MAX_GAP"
          step="1"
          :value="gap"
          aria-label="格子间距"
          :disabled="busy"
          @input="onGapInput"
        />
        <output>{{ gap }}px</output>
      </label>
      <label class="quality-control">
        <span>预览质量</span>
        <select :value="quality" aria-label="预览质量" @change="onQualityChange">
          <option v-for="option in previewQualityOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
      <div class="zoom-controls" role="group" aria-label="时间线缩放">
        <button type="button" aria-label="缩小时间线" title="缩小" @click="emit('zoom', -8)">
          <ZoomOut :size="15" aria-hidden="true" />
        </button>
        <button type="button" aria-label="时间线适配宽度" title="适配宽度" @click="emit('fit')">
          <Maximize2 :size="14" aria-hidden="true" />
        </button>
        <button type="button" aria-label="放大时间线" title="放大" @click="emit('zoom', 8)">
          <ZoomIn :size="15" aria-hidden="true" />
        </button>
      </div>
      <button type="button" class="edit-control" @click="emit('edit')">
        <SlidersHorizontal :size="14" aria-hidden="true" />
        旅行者设置
      </button>
    </div>
  </header>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  flex-wrap: wrap;
  flex: none;
  padding-bottom: var(--spacing-2);
  border-bottom: 1px solid var(--color-border);
}

.head-status {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 6px;
  overflow: hidden;
}

.status-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--color-ok);
}

.status-now {
  min-width: 0;
  overflow: hidden;
  color: var(--color-fg-1);
  font-size: var(--text-caption);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-divider {
  width: 1px;
  height: 12px;
  flex: none;
  margin: 0 2px;
  background: var(--color-border);
}

.status-chip {
  flex: none;
  padding: 2px 7px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-bg-2);
  color: var(--color-fg-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  white-space: nowrap;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-2);
  margin-left: auto;
}

.gap-control {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  height: 28px;
  padding: 0 var(--spacing-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.gap-control input[type='range'] {
  width: 72px;
  accent-color: var(--color-primary);
  cursor: pointer;
}

.gap-control output {
  min-width: 30px;
  color: var(--color-fg-1);
  font-family: var(--font-mono);
  font-size: 10px;
  text-align: right;
}

.quality-control {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  height: 28px;
  padding: 0 var(--spacing-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.quality-control select {
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-fg-1);
  font: inherit;
  cursor: pointer;
}

.zoom-controls {
  display: flex;
  align-items: center;
  gap: 2px;
}

.zoom-controls button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  color: var(--color-fg-2);
  cursor: pointer;
  transition:
    background-color 120ms ease-out,
    color 120ms ease-out;
}

.zoom-controls button:hover {
  background: var(--color-bg-3);
  color: var(--color-fg-1);
}

.edit-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg-2);
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
}

.edit-control:hover {
  background: var(--color-bg-3);
  color: var(--color-fg-1);
}
</style>
