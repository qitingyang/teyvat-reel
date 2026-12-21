<script setup lang="ts">
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Settings,
} from 'lucide-vue-next'

defineProps<{
  leftOpen: boolean
  rightOpen: boolean
  leftControls: string
  rightControls: string
  leftAvailable: boolean
  rightAvailable: boolean
}>()

const emit = defineEmits<{ 'toggle-left': []; 'toggle-right': []; 'open-settings': [] }>()
</script>

<template>
  <div class="titlebar" style="app-region: drag; -webkit-app-region: drag; user-select: none">
    <div class="titlebar-content">
      <h1 class="product">提瓦特映画</h1>
      <div class="controls">
        <button
          v-if="leftAvailable"
          type="button"
          class="titlebar-button"
          :aria-expanded="leftOpen"
          :aria-controls="leftControls"
          :aria-label="leftOpen ? '收起素材栏' : '展开素材栏'"
          style="app-region: no-drag; -webkit-app-region: no-drag"
          @click="emit('toggle-left')"
        >
          <PanelLeftClose v-if="leftOpen" :size="16" aria-hidden="true" />
          <PanelLeftOpen v-else :size="16" aria-hidden="true" />
          <span class="label">素材</span>
        </button>
        <button
          v-if="rightAvailable"
          type="button"
          class="titlebar-button"
          :aria-expanded="rightOpen"
          :aria-controls="rightControls"
          :aria-label="rightOpen ? '收起面板栏' : '展开面板栏'"
          style="app-region: no-drag; -webkit-app-region: no-drag"
          @click="emit('toggle-right')"
        >
          <PanelRightClose v-if="rightOpen" :size="16" aria-hidden="true" />
          <PanelRightOpen v-else :size="16" aria-hidden="true" />
          <span class="label">面板</span>
        </button>
        <span v-if="leftAvailable || rightAvailable" class="divider" aria-hidden="true"></span>
        <button
          type="button"
          class="titlebar-button"
          aria-label="打开设置"
          style="app-region: no-drag; -webkit-app-region: no-drag"
          @click="emit('open-settings')"
        >
          <Settings :size="16" aria-hidden="true" />
          <span class="label">设置</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.titlebar {
  position: relative;
  height: 40px;
  flex: none;
  border-bottom: 1px solid var(--color-border-subtle);
  background-color: var(--color-bg-0);
}

.titlebar-content {
  position: absolute;
  top: 0;
  left: 0;
  right: 138px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 40px;
  padding: 0 var(--spacing-3);
}

.product {
  min-width: 0;
  margin: 0;
  font-size: var(--text-caption);
  font-weight: 400;
  color: var(--color-fg-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.controls {
  display: flex;
  gap: var(--spacing-1);
  flex: none;
}

.titlebar-button {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  height: var(--control-height-sm);
  padding: 0 var(--spacing-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
  transition:
    background-color var(--duration-fast) var(--ease-standard),
    color var(--duration-fast) var(--ease-standard);
}

.titlebar-button:hover {
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.divider {
  width: 1px;
  height: 16px;
  align-self: center;
  background-color: var(--color-border-subtle);
}
</style>
