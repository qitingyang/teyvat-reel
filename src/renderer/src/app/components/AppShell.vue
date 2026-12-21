<script setup lang="ts">
import { computed, ref, useSlots } from 'vue'
import { PanelLeftOpen, PanelRightOpen } from 'lucide-vue-next'
import AppTitlebar from './AppTitlebar.vue'

const slots = useSlots()
const hasLeft = computed(() => slots.left !== undefined)
const hasRight = computed(() => slots.right !== undefined)
const props = withDefaults(defineProps<{ rightVisible?: boolean }>(), { rightVisible: true })
const showRight = computed(() => hasRight.value && props.rightVisible)
const leftOpen = ref(true)
const rightOpen = ref(true)

const LEFT_ID = 'shell-left'
const RIGHT_ID = 'shell-right'

const emit = defineEmits<{ 'open-settings': [] }>()
</script>

<template>
  <div class="shell">
    <AppTitlebar
      :left-open="leftOpen"
      :right-open="rightOpen"
      :left-controls="LEFT_ID"
      :right-controls="RIGHT_ID"
      :left-available="hasLeft"
      :right-available="showRight"
      @toggle-left="leftOpen = !leftOpen"
      @toggle-right="rightOpen = !rightOpen"
      @open-settings="emit('open-settings')"
    />

    <div class="body">
      <template v-if="hasLeft">
        <aside v-show="leftOpen" :id="LEFT_ID" class="pane pane-left" aria-label="素材栏">
          <slot name="left" />
        </aside>
        <div v-show="!leftOpen" class="rail rail-left">
          <button
            type="button"
            class="icon-button ghost"
            aria-controls="shell-left"
            :aria-expanded="leftOpen"
            aria-label="展开素材栏"
            @click="leftOpen = true"
          >
            <PanelLeftOpen :size="16" aria-hidden="true" />
          </button>
        </div>
      </template>

      <main class="pane pane-center">
        <slot name="center" />
      </main>

      <template v-if="hasRight">
        <div v-show="showRight && !rightOpen" class="rail rail-right">
          <button
            type="button"
            class="icon-button ghost"
            aria-controls="shell-right"
            :aria-expanded="rightOpen"
            aria-label="展开面板栏"
            @click="rightOpen = true"
          >
            <PanelRightOpen :size="16" aria-hidden="true" />
          </button>
        </div>
        <aside
          v-show="showRight && rightOpen"
          :id="RIGHT_ID"
          class="pane pane-right"
          aria-label="面板栏"
        >
          <slot name="right" />
        </aside>
      </template>
    </div>
  </div>
</template>

<style scoped>
.shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: var(--color-bg-0);
}

.body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.pane {
  min-height: 0;
  overflow: auto;
}

.pane-left {
  flex: none;
  width: 280px;
  background-color: var(--color-bg-1);
  border-right: 1px solid var(--color-border-subtle);
}

.pane-center {
  flex: 1;
  min-width: 480px;
  background-color: var(--color-bg-0);
  padding: var(--spacing-4);
}

.pane-right {
  flex: none;
  width: 320px;
  background-color: var(--color-bg-1);
  border-left: 1px solid var(--color-border-subtle);
}

.rail {
  flex: none;
  width: 44px;
  display: flex;
  justify-content: center;
  padding-top: var(--spacing-2);
  background-color: var(--color-bg-1);
}

.rail-left {
  border-right: 1px solid var(--color-border-subtle);
}

.rail-right {
  border-left: 1px solid var(--color-border-subtle);
}
</style>
