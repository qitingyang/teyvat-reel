<script setup lang="ts">
defineProps<{
  width: number
  ticks: { second: number; label: string }[]
  pixelsPerSecond: number
  playheadSeconds: number
}>()

const emit = defineEmits<{
  'seek-start': [event: PointerEvent]
}>()

function onPointerDown(event: PointerEvent): void {
  emit('seek-start', event)
}
</script>

<template>
  <div class="ruler" :style="{ width: `${width}px` }" @pointerdown="onPointerDown">
    <div class="ruler-corner" @pointerdown.stop>
      <slot name="controls" />
    </div>
    <span
      v-for="tick in ticks"
      :key="tick.second"
      class="tick"
      :style="{ left: `${Math.round(tick.second * pixelsPerSecond)}px` }"
    >
      {{ tick.label }}
    </span>
    <span
      class="ruler-handle"
      :style="{ left: `${Math.round(playheadSeconds * pixelsPerSecond)}px` }"
      aria-hidden="true"
    ></span>
  </div>
</template>

<style scoped>
.ruler {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 30px;
  margin-left: 128px;
  cursor: crosshair;
  touch-action: none;
  user-select: none;
  background: var(--color-bg-1);
  border-bottom: 1px solid var(--color-border-subtle);
}

.ruler-corner {
  position: sticky;
  left: 0;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 128px;
  height: 100%;
  margin-left: -128px;
  background: var(--color-bg-1);
  border-right: 1px solid var(--color-border-subtle);
}

.tick {
  position: absolute;
  top: 5px;
  left: 0;
  color: var(--color-fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  transform: translateX(3px);
}

.tick::after {
  content: '';
  position: absolute;
  top: 17px;
  left: 0;
  height: 7px;
  border-left: 1px solid var(--color-fg-3);
}

.ruler-handle {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 1;
  width: 10px;
  height: 8px;
  margin-left: -4px;
  border-radius: 2px;
  background: var(--color-fg-1);
  pointer-events: none;
}
</style>
