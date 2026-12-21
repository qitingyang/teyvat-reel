<script setup lang="ts">
import { computed } from 'vue'
import { elementClass } from '@renderer/core/ui/elementStyle'
import { formatSeconds } from '../model/format'
import type { TrackDefinition } from '../model/track-definitions'
import { isTrackItemActive, type TrackItem } from '../model/track-items'

const props = defineProps<{
  track: TrackDefinition
  items: TrackItem[]
  pixelsPerSecond: number
  playheadSeconds: number
  audioBars: Map<string, number[]>
  gridStep: number
}>()

const emit = defineEmits<{
  'seek-start': [event: PointerEvent]
}>()

const trackItems = computed(() => props.items.filter((item) => item.kind === props.track.kind))

function itemWidth(item: TrackItem, seam = 2): number {
  return Math.max(6, Math.round(item.duration * props.pixelsPerSecond) - seam)
}

function itemStyle(item: TrackItem): Record<string, string> {
  const seam = item.kind === 'batch' ? 0 : 2
  return {
    left: `${Math.round(item.start * props.pixelsPerSecond)}px`,
    width: `${itemWidth(item, seam)}px`,
  }
}

function itemElementClass(item: TrackItem): string {
  return item.element === null ? '' : elementClass(item.element)
}

function isActive(item: TrackItem): boolean {
  return isTrackItemActive(item, props.playheadSeconds)
}

function onPointerDown(event: PointerEvent): void {
  emit('seek-start', event)
}
</script>

<template>
  <section class="track" :class="[`track-${track.kind}`, { 'is-pending': track.pending }]">
    <div class="track-head">
      <span
        class="track-badge"
        :class="{ 'is-audio': track.kind === 'audio' || track.kind === 'bgm' }"
      >
        {{ track.badge }}
      </span>
      <strong>{{ track.name }}</strong>
      <span v-if="track.note" class="track-note is-pending">{{ track.note }}</span>
    </div>

    <div
      class="track-body"
      :style="{ '--grid-step': `${gridStep}px`, height: `${track.height}px` }"
      @pointerdown="onPointerDown"
    >
      <div
        v-for="item in trackItems"
        :key="`${track.kind}-${item.key}`"
        :class="[
          itemElementClass(item),
          `item-${item.kind}`,
          {
            clip: item.kind === 'opening' || item.kind === 'intro' || item.kind === 'batch',
            'item-audio': item.kind === 'audio' || item.kind === 'bgm',
            active: isActive(item),
          },
        ]"
        :style="itemStyle(item)"
        :title="`${item.label} · ${item.meta} · ${formatSeconds(item.start)}`"
      >
        <template v-if="item.kind === 'opening'">
          <span class="intro-body">
            <strong>开场 · 旅行者名片</strong>
            <span v-if="itemWidth(item) >= 96">{{ item.meta }}</span>
          </span>
        </template>
        <template v-else-if="item.kind === 'intro'">
          <span class="intro-body">
            <strong>{{ item.element }} · 转场</strong>
            <span v-if="itemWidth(item) >= 96">{{ item.meta }}</span>
          </span>
        </template>
        <template v-else-if="item.kind === 'batch'">
          <span class="film">
            <span class="batch-name">{{ item.label }}</span>
          </span>
          <span class="clip-label clip-meta">
            <span>{{ item.meta }}</span>
          </span>
        </template>
        <template v-else>
          <span class="wave" aria-hidden="true">
            <i
              v-for="(height, index) in audioBars.get(item.key)"
              :key="index"
              :style="{ height: `${height}%` }"
            ></i>
          </span>
          <span class="audio-label">{{ item.label }}</span>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.track {
  display: grid;
  grid-template-columns: 128px 1fr;
  border-bottom: 1px solid var(--color-border-subtle);
}

.track:last-of-type {
  border-bottom: 0;
}

.track-head {
  position: sticky;
  left: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--spacing-2);
  border-right: 1px solid var(--color-border-subtle);
  background: var(--color-bg-1);
}

.track-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 3px;
  background: var(--color-bg-3);
  color: var(--color-fg-1);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
}

.track-badge.is-audio {
  background: color-mix(in srgb, var(--color-ok) 24%, var(--color-bg-3));
  color: var(--color-ok);
}

.track-head strong {
  flex: none;
  color: var(--color-fg-1);
  font-size: var(--text-caption);
  font-weight: 600;
}

.track-head .track-note {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  gap: 4px;
  padding: 1px 4px;
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-sm);
  color: var(--color-fg-2);
  font-size: 11px;
  line-height: 1.4;
}

.track-head .track-note::before {
  content: '';
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
}

.track-head .track-note.is-pending {
  border-color: color-mix(in srgb, var(--color-warn) 45%, transparent);
  color: var(--color-warn);
}

.track-body {
  position: relative;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
  background:
    repeating-linear-gradient(
      to right,
      transparent 0,
      transparent calc(var(--grid-step) - 1px),
      color-mix(in srgb, var(--color-fg-3) 12%, transparent) var(--grid-step)
    ),
    var(--color-bg-0);
}

.clip,
.item-audio {
  position: absolute;
  top: 5px;
  bottom: 5px;
  display: flex;
  min-width: 6px;
  container-type: inline-size;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--el-accent) 55%, transparent);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--el-tint) 72%, var(--color-bg-2));
}

.clip {
  flex-direction: column;
  padding: 0 0 0 3px;
  box-shadow: inset 3px 0 0 var(--el-accent);
}

.item-intro,
.item-opening {
  background: repeating-linear-gradient(
    135deg,
    color-mix(in srgb, var(--el-tint) 85%, var(--color-bg-2)) 0 9px,
    color-mix(in srgb, var(--el-tint) 60%, var(--color-bg-2)) 9px 18px
  );
}

.item-opening {
  --el-accent: var(--color-fg-2);
  --el-tint: var(--color-bg-3);
}

.item-batch + .item-batch {
  margin-left: -1px;
}

.intro-body {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  overflow: hidden;
  padding: 2px 6px 2px 6px;
  background: color-mix(in srgb, var(--color-bg-1) 88%, transparent);
}

.intro-body strong {
  overflow: hidden;
  color: var(--el-accent);
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.intro-body span {
  flex: none;
  color: color-mix(in srgb, var(--color-fg-2) 80%, var(--el-accent));
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
}

.film {
  display: flex;
  flex: 1;
  min-height: 0;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--el-accent) 60%, var(--color-bg-0)),
    color-mix(in srgb, var(--el-accent) 25%, var(--color-bg-3))
  );
}

.batch-name {
  overflow: hidden;
  color: var(--color-fg-1);
  font-size: 15px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.clip-label {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 2px 6px 2px 3px;
  background: color-mix(in srgb, var(--color-bg-1) 88%, transparent);
}

.clip-meta {
  justify-content: flex-end;
}

.clip-label strong {
  overflow: hidden;
  color: var(--color-fg-1);
  font-size: 11px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.clip-label span {
  flex: none;
  overflow: hidden;
  color: color-mix(in srgb, var(--color-fg-2) 80%, var(--el-accent));
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
}

.item-audio {
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 6px;
  padding: 0 6px;
  border-style: dashed;
  background: color-mix(in srgb, var(--el-tint) 35%, var(--color-bg-2));
}

.track-audio.is-pending .item-audio {
  opacity: 0.55;
}

.item-bgm .audio-label {
  display: none;
}

.wave {
  display: flex;
  flex: 1;
  min-height: 0;
  align-items: center;
  gap: 1px;
  width: 100%;
}

.wave i {
  flex: 1;
  min-width: 1px;
  border-radius: 1px;
  background: var(--el-accent);
  opacity: 0.75;
}

.audio-label {
  flex: none;
  min-width: 0;
  overflow: hidden;
  color: var(--color-fg-1);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@container (max-width: 96px) {
  .batch-name {
    font-size: 12px;
  }

  .intro-body span,
  .clip-meta {
    display: none;
  }
}

@container (max-width: 64px) {
  .batch-name {
    font-size: 11px;
  }

  .intro-body strong {
    font-size: 11px;
  }
}

@container (max-width: 32px) {
  .audio-label {
    display: none;
  }
}

@container (max-width: 28px) {
  .batch-name,
  .intro-body {
    display: none;
  }
}

.clip.active {
  border-color: var(--el-accent);
  background: color-mix(in srgb, var(--el-tint) 92%, var(--color-bg-2));
  box-shadow:
    inset 3px 0 0 var(--el-accent),
    0 0 0 1px var(--el-accent);
}

.item-audio.active {
  border-color: var(--el-accent);
  border-style: solid;
  box-shadow: 0 0 0 1px var(--el-accent);
}
</style>
