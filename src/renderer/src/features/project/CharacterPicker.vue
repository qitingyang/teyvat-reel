<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { ChevronDown, Search, X } from 'lucide-vue-next'
import { isCustomCharacterKey, type CustomLibrarySnapshot } from '@shared/domain/custom-library'
import {
  OTHER_CHARACTER_ELEMENT,
  type CharacterElement,
  type ClipRef,
  type Element,
} from '@shared/domain/library'
import { elementClass } from '@renderer/core/ui/elementStyle'
import { buildPickerElements, formatCharacterLabel, pickerLabel } from './character-picker'
import { usePickerOpen } from './picker-open'

const props = defineProps<{
  element: Element
  modelValue: string
  clips: ClipRef[]
  customLibrary: CustomLibrarySnapshot | null
  voiceless: ReadonlySet<string>
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [characterKey: string]
}>()

const pickerOpen = usePickerOpen(useId())

const open = computed(() => pickerOpen.isOpen())
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const root = ref<HTMLElement | null>(null)
const popup = ref<HTMLElement | null>(null)

const placement = ref({ left: 0, top: 0 })

const POPUP_WIDTH = 520
const POPUP_MARGIN = 8

const selectedClip = computed(
  () => props.clips.find((clip) => clip.key === props.modelValue) ?? null,
)

const selectedLabel = computed(() => {
  if (selectedClip.value !== null) return pickerLabel(selectedClip.value, props.element)
  if (props.modelValue === '') return ''
  return formatCharacterLabel(props.modelValue, props.clips, props.customLibrary)
})

const selectedUnavailable = computed(() => props.modelValue !== '' && selectedClip.value === null)

const elements = computed(() => buildPickerElements(props.clips, props.element, query.value))

const resultCount = computed(() =>
  elements.value.reduce((total, column) => total + column.clips.length, 0),
)

const activeElement = ref<CharacterElement | null>(null)

const activeColumn = computed(
  () =>
    elements.value.find((item) => item.element === activeElement.value) ??
    elements.value[0] ??
    null,
)

function select(characterKey: string): void {
  emit('update:modelValue', characterKey)
  close()
}

function clear(): void {
  emit('update:modelValue', '')
  close()
}

function openPopup(): void {
  if (props.disabled) return
  pickerOpen.open()
  query.value = ''
  activeElement.value = props.element
  void nextTick(() => {
    searchInput.value?.focus()
    updatePlacement()
  })
}

function updatePlacement(): void {
  const trigger = root.value
  const panel = popup.value
  if (trigger === null || panel === null) return
  const rect = trigger.getBoundingClientRect()
  const width = POPUP_WIDTH
  const height = panel.offsetHeight
  const maxLeft = Math.max(POPUP_MARGIN, window.innerWidth - width - POPUP_MARGIN)
  const left = Math.min(Math.max(POPUP_MARGIN, rect.left), maxLeft)
  const below = rect.bottom + POPUP_MARGIN
  const above = rect.top - height - POPUP_MARGIN
  const top = below + height <= window.innerHeight ? below : Math.max(POPUP_MARGIN, above)
  placement.value = { left, top }
}

function close(): void {
  pickerOpen.close()
  query.value = ''
}

function toggle(): void {
  if (open.value) close()
  else openPopup()
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (!open.value) return
    event.preventDefault()
    event.stopPropagation()
    close()
    return
  }
  if (event.key === 'ArrowDown' && !open.value) {
    event.preventDefault()
    openPopup()
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  if (!open.value) return
  const target = event.target
  if (!(target instanceof Node)) return
  if (root.value?.contains(target) === true) return
  close()
}

function onWindowResize(): void {
  if (open.value) updatePlacement()
}

function removeListeners(): void {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  window.removeEventListener('resize', onWindowResize)
}

watch(open, (isOpen) => {
  if (isOpen) {
    document.addEventListener('pointerdown', onDocumentPointerDown)
    window.addEventListener('resize', onWindowResize)
    return
  }
  removeListeners()
})

onBeforeUnmount(() => {
  removeListeners()
  close()
})

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) close()
  },
)
</script>

<template>
  <div ref="root" class="picker" :class="elementClass(element)" @keydown="onKeydown">
    <button
      type="button"
      class="control"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="listbox"
      :aria-label="`${element}元素角色，当前 ${selectedLabel === '' ? '未选择' : selectedLabel}`"
      @click="toggle"
    >
      <span
        class="value"
        :class="{ placeholder: selectedLabel === '', unavailable: selectedUnavailable }"
      >
        {{ selectedLabel === '' ? '请选择角色' : selectedLabel }}
      </span>
      <ChevronDown :size="14" aria-hidden="true" />
    </button>

    <div
      v-if="open"
      ref="popup"
      class="popup"
      :style="{ left: `${placement.left}px`, top: `${placement.top}px` }"
    >
      <div class="search-row">
        <Search :size="14" class="search-icon" aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="query"
          type="text"
          class="search"
          placeholder="搜索角色"
          aria-label="搜索角色"
        />
        <button
          v-if="query !== ''"
          type="button"
          class="clear"
          title="清空搜索"
          aria-label="清空搜索"
          @click="query = ''"
        >
          <X :size="14" aria-hidden="true" />
        </button>
      </div>

      <p v-if="resultCount === 0" class="empty">没有匹配「{{ query.trim() }}」的角色</p>

      <div v-else class="panes">
        <nav class="element-rail" :aria-label="`${element}元素可选角色分组`">
          <button
            v-for="item in elements"
            :key="item.element"
            type="button"
            class="rail-item"
            :class="[
              elementClass(item.element),
              { active: item.element === activeColumn?.element },
            ]"
            :aria-current="item.element === activeColumn?.element"
            @click="activeElement = item.element"
          >
            <span class="rail-dot" aria-hidden="true"></span>
            <span class="rail-label">
              {{ item.element === OTHER_CHARACTER_ELEMENT ? '其他' : `${item.element}元素` }}
            </span>
            <span class="rail-count">{{ item.clips.length }}</span>
          </button>
        </nav>

        <section v-if="activeColumn" class="grid" :class="elementClass(activeColumn.element)">
          <h3 class="grid-title">
            <span class="grid-dot" aria-hidden="true"></span>
            {{ activeColumn.label }}
          </h3>
          <ul class="grid-list" role="listbox" :aria-label="`${activeColumn.label}角色`">
            <li v-for="clip in activeColumn.clips" :key="clip.key">
              <button
                type="button"
                class="option"
                :class="{ selected: clip.key === modelValue }"
                role="option"
                :aria-selected="clip.key === modelValue"
                @click="select(clip.key)"
              >
                <span class="option-name">{{ clip.character }}</span>
                <span
                  v-if="isCustomCharacterKey(clip.key) || voiceless.has(clip.key)"
                  class="option-tags"
                >
                  <span v-if="isCustomCharacterKey(clip.key)" class="option-tag">自定义</span>
                  <span v-if="voiceless.has(clip.key)" class="option-tag">无语音</span>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </div>

      <div class="popup-footer">
        <button type="button" class="footer-btn" :disabled="modelValue === ''" @click="clear">
          清除选择
        </button>
        <span class="count">{{ resultCount }} 个角色</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
  flex: 1;
  min-width: 0;
}

.control {
  width: 100%;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
  padding: 0 var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.control:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.control:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.value.placeholder {
  color: var(--color-fg-2);
}

.value.unavailable {
  color: var(--color-warn);
}

.popup {
  position: fixed;
  z-index: 20;
  width: 520px;
  max-width: calc(100vw - var(--spacing-8));
  display: flex;
  flex-direction: column;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-1);
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
}

.search-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-2) var(--spacing-3);
  border-bottom: 1px solid var(--color-border);
}

.search-icon {
  flex: none;
  color: var(--color-fg-3);
}

.search {
  flex: 1;
  min-width: 0;
  height: 24px;
  border: 0;
  background-color: transparent;
  color: var(--color-fg-1);
  font-size: var(--text-body);
}

.search:focus {
  outline: none;
}

.clear {
  flex: none;
  display: inline-flex;
  padding: 0;
  border: 0;
  background-color: transparent;
  color: var(--color-fg-2);
  cursor: pointer;
}

.clear:hover {
  color: var(--color-fg-1);
}

.empty {
  margin: 0;
  padding: var(--spacing-6) var(--spacing-3);
  text-align: center;
  font-size: var(--text-body);
  color: var(--color-fg-2);
}

.panes {
  display: flex;
  min-height: 0;
  max-height: 320px;
}

.element-rail {
  flex: none;
  width: 108px;
  padding: var(--spacing-2);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  border-right: 1px solid var(--color-border);
  overflow-y: auto;
}

.rail-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  border: 0;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-body);
  text-align: left;
  cursor: pointer;
}

.rail-item:hover {
  background-color: var(--color-bg-3);
  color: var(--color-fg-1);
}

.rail-item.active {
  background-color: var(--el-tint);
  color: var(--color-fg-1);
}

.rail-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--el-accent);
}

.rail-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rail-count {
  flex: none;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.grid {
  flex: 1;
  min-width: 0;
  padding: var(--spacing-3);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.grid-title {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  margin: 0;
  font-size: var(--text-caption);
  font-weight: 600;
  color: var(--color-fg-2);
}

.grid-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--el-accent);
}

.grid-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: var(--spacing-1);
  overflow-y: auto;
}

.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-1);
  padding: var(--spacing-1) var(--spacing-2);
  border: 0;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--color-fg-1);
  font-size: var(--text-body);
  text-align: left;
  cursor: pointer;
}

.option:hover {
  background-color: var(--color-bg-3);
}

.option.selected {
  background-color: var(--el-tint);
  color: var(--color-fg-1);
}

.option-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.option-tags {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
}

.option-tag {
  flex: none;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.popup-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
  padding: var(--spacing-2) var(--spacing-3);
  border-top: 1px solid var(--color-border);
}

.footer-btn {
  padding: 0;
  border: 0;
  background-color: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
}

.footer-btn:hover:not(:disabled) {
  color: var(--color-fg-1);
}

.footer-btn:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.count {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}
</style>
