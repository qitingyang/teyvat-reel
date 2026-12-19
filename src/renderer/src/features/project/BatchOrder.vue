<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight } from 'lucide-vue-next'
import type { Element, LibrarySnapshot } from '@shared/domain/library'
import { resolveElementOrder, resolveOrder, type Project } from '@shared/domain/project'
import { elementClass } from '@renderer/core/ui/elementStyle'
import { formatCharacterLabel } from './character-picker'

const props = defineProps<{ project: Project; library: LibrarySnapshot | null; busy: boolean }>()
const emit = defineEmits<{ update: [project: Project] }>()

const groups = computed(() => {
  const clips = props.library?.clips.clips ?? []
  const customLibrary = props.library?.custom ?? null
  return resolveElementOrder(props.project.elementOrder).map((element) => {
    const counts = new Map<string, number>()
    for (const traveler of props.project.travelers) {
      const characterKey = (traveler.picks[element] ?? '').trim()
      if (characterKey === '') continue
      counts.set(characterKey, (counts.get(characterKey) ?? 0) + 1)
    }

    const names = new Map(
      [...counts.keys()].map(
        (characterKey) =>
          [characterKey, formatCharacterLabel(characterKey, clips, customLibrary)] as const,
      ),
    )
    const order = resolveOrder(props.project.order[element], counts, names)
    return {
      element,
      items: order.map((characterKey) => ({
        key: characterKey,
        label: formatCharacterLabel(characterKey, clips, customLibrary),
        count: counts.get(characterKey) ?? 0,
      })),
    }
  })
})

const activeGroups = computed(() => groups.value.filter((group) => group.items.length > 0).length)
const expandedElements = ref<Element[]>([])
const groupBodyIdPrefix = useId()

function groupBodyId(element: Element): string {
  return `${groupBodyIdPrefix}-${element}`
}

function isExpanded(element: Element): boolean {
  return expandedElements.value.includes(element)
}

function toggleElement(element: Element): void {
  expandedElements.value = isExpanded(element)
    ? expandedElements.value.filter((item) => item !== element)
    : [...expandedElements.value, element]
}

function moveElement(index: number, offset: -1 | 1): void {
  const target = index + offset
  if (target < 0 || target >= groups.value.length) return

  const elementOrder = groups.value.map((group) => group.element)
  ;[elementOrder[index], elementOrder[target]] = [elementOrder[target], elementOrder[index]]
  emit('update', { ...props.project, elementOrder })
}

function move(element: Element, index: number, offset: -1 | 1): void {
  const group = groups.value.find((item) => item.element === element)
  if (group === undefined) return
  const target = index + offset
  if (target < 0 || target >= group.items.length) return

  const order = group.items.map((item) => item.key)
  ;[order[index], order[target]] = [order[target], order[index]]
  emit('update', {
    ...props.project,
    order: { ...props.project.order, [element]: order },
  })
}
</script>

<template>
  <section class="batch-order">
    <header class="head">
      <h3 class="title">批次顺序</h3>
      <p class="summary">
        {{ project.travelers.length }} 位旅行者 · {{ activeGroups }} 个元素有批次
      </p>
      <p class="hint">
        点击元素标题展开或收起批次；用右侧箭头调整七个元素的前后顺序，展开后可调整元素内角色批次。
      </p>
    </header>

    <div class="groups">
      <section v-for="(group, groupIndex) in groups" :key="group.element" class="group">
        <div class="group-head">
          <h4 class="group-title" :class="elementClass(group.element)">
            <button
              type="button"
              class="group-toggle"
              :aria-expanded="isExpanded(group.element)"
              :aria-controls="groupBodyId(group.element)"
              :title="`${isExpanded(group.element) ? '收起' : '展开'}${group.element}元素批次`"
              @click="toggleElement(group.element)"
            >
              <ChevronDown
                v-if="isExpanded(group.element)"
                class="toggle-icon"
                :size="16"
                aria-hidden="true"
              />
              <ChevronRight v-else class="toggle-icon" :size="16" aria-hidden="true" />
              <span class="dot" aria-hidden="true"></span>
              {{ group.element }}
              <span class="count">{{ group.items.length }} 批</span>
            </button>
          </h4>
          <div class="actions">
            <button
              type="button"
              class="icon-button"
              :disabled="busy || groupIndex === 0"
              :aria-label="`上移元素段落${group.element}`"
              :title="`上移元素段落：${group.element}`"
              @click="moveElement(groupIndex, -1)"
            >
              <ArrowUp :size="14" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="busy || groupIndex === groups.length - 1"
              :aria-label="`下移元素段落${group.element}`"
              :title="`下移元素段落：${group.element}`"
              @click="moveElement(groupIndex, 1)"
            >
              <ArrowDown :size="14" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div v-show="isExpanded(group.element)" :id="groupBodyId(group.element)" class="group-body">
          <p v-if="group.items.length === 0" class="empty">还没有旅行者选择这个元素的角色。</p>
          <ol v-else class="list">
            <li v-for="(item, index) in group.items" :key="item.key" class="row">
              <span class="index">{{ index + 1 }}</span>
              <span class="name" :title="item.label">{{ item.label }}</span>
              <span class="picked">{{ item.count }} 人选择</span>
              <div class="actions">
                <button
                  type="button"
                  class="icon-button"
                  :disabled="busy || index === 0"
                  :aria-label="`上移${item.label}`"
                  @click="move(group.element, index, -1)"
                >
                  <ArrowUp :size="14" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="icon-button"
                  :disabled="busy || index === group.items.length - 1"
                  :aria-label="`下移${item.label}`"
                  @click="move(group.element, index, 1)"
                >
                  <ArrowDown :size="14" aria-hidden="true" />
                </button>
              </div>
            </li>
          </ol>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.batch-order {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: var(--spacing-4);
}

.head {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.title {
  margin: 0;
  font-size: var(--text-heading);
  line-height: var(--text-heading--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.summary,
.hint {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.groups {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.group {
  padding: var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-1);
}

.group-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.group-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--text-body);
  font-weight: 600;
  color: var(--color-fg-1);
}

.group-toggle {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  width: 100%;
  min-width: 0;
  min-height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.group-toggle:hover .toggle-icon {
  color: var(--color-fg-1);
}

.group-toggle:focus-visible {
  outline: 2px solid var(--color-fg-1);
  outline-offset: 3px;
}

.toggle-icon {
  flex: none;
  color: var(--color-fg-2);
  transition: color 120ms ease-out;
}

.dot {
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 9999px;
  background-color: var(--el-accent, var(--color-fg-2));
}

.count {
  margin-left: auto;
  font-size: var(--text-caption);
  font-weight: 400;
  color: var(--color-fg-2);
}

.group-body {
  margin-top: var(--spacing-2);
}

.empty {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  min-height: 30px;
  padding: 0 var(--spacing-2);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-2);
}

.index {
  width: 18px;
  flex: none;
  color: var(--color-fg-2);
  font-family: var(--font-mono);
  font-size: var(--text-caption);
  text-align: right;
}

.name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--color-fg-1);
  font-size: var(--text-body);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picked {
  flex: none;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.actions {
  flex: none;
  display: flex;
  gap: var(--spacing-1);
}

.icon-button {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-1);
  color: var(--color-fg-2);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.icon-button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.icon-button:focus-visible {
  outline: 2px solid var(--color-fg-1);
  outline-offset: 2px;
}

.icon-button:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}
</style>
