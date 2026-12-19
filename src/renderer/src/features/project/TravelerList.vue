<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-vue-next'
import ModalDialog from '@renderer/core/ui/ModalDialog.vue'
import {
  TRAVELER_COUNTS,
  defaultLayout,
  layoutCapacity,
  layoutLabel,
  layoutsFor,
  type GridLayout,
} from '@shared/domain/layout'
import { ELEMENTS } from '@shared/domain/library'
import {
  MAX_TRAVELER_NAME,
  missingPicks,
  type Traveler,
  type Project,
} from '@shared/domain/project'
import { toCardUrl } from '@shared/domain/asset-url'

const props = defineProps<{
  projectId: string
  project: Project
  selectedId: string | null
  busy: boolean
}>()

const emit = defineEmits<{
  update: [project: Project]
  select: [id: string]
}>()

const newName = ref('')
const validationError = ref<string | null>(null)
const pendingRemove = ref<Traveler | null>(null)
const pendingTravelerId = ref<string | null>(null)
const listExpanded = ref(true)
const listBodyId = useId()

const capacity = computed(() => layoutCapacity(props.project.layout))
const emptySlots = computed(() => capacity.value - props.project.travelers.length)
const full = computed(() => emptySlots.value === 0)
const layoutOptions = computed(() => layoutsFor(capacity.value))

const layoutKey = (layout: GridLayout): string => `${layout.columns}x${layout.rows}`

const selectedCount = ref(capacity.value)
const selectedLayout = ref(layoutKey(props.project.layout))
watch(capacity, (value) => {
  selectedCount.value = value
})
watch(
  () => props.project.layout,
  (layout) => {
    selectedLayout.value = layoutKey(layout)
  },
)

const incompleteCount = computed(
  () => props.project.travelers.filter((traveler) => missingPicks(traveler).length > 0).length,
)

function settlePendingTraveler(): void {
  const id = pendingTravelerId.value
  if (id === null) return
  if (props.project.travelers.some((traveler) => traveler.id === id)) {
    pendingTravelerId.value = null
    newName.value = ''
    emit('select', id)
    return
  }
  if (!props.busy) pendingTravelerId.value = null
}

watch(
  () => props.project.travelers,
  () => {
    settlePendingTraveler()
  },
)
watch(
  () => props.busy,
  (busy, wasBusy) => {
    if (wasBusy && !busy) settlePendingTraveler()
  },
)

function randomId(): string {
  const bytes = new Uint8Array(6)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function addTraveler(): void {
  if (props.busy || pendingTravelerId.value !== null) return
  const name = newName.value.trim()
  if (name === '') {
    validationError.value = '请输入旅行者昵称'
    return
  }
  if (full.value) {
    validationError.value = `已达 ${capacity.value} 人上限，请先增加人数再添加`
    return
  }
  const traveler: Traveler = {
    id: randomId(),
    name,
    card: null,
    picks: Object.fromEntries(ELEMENTS.map((element) => [element, ''])) as Traveler['picks'],
  }
  validationError.value = null
  pendingTravelerId.value = traveler.id
  emit('update', { ...props.project, travelers: [...props.project.travelers, traveler] })
}

function changeCount(): void {
  const layout = defaultLayout(selectedCount.value)
  if (layout === null) {
    selectedCount.value = capacity.value
    return
  }
  validationError.value = null
  emit('update', { ...props.project, layout })
}

function changeLayout(): void {
  const layout = layoutOptions.value.find(
    (candidate) => layoutKey(candidate) === selectedLayout.value,
  )
  if (layout === undefined) {
    selectedLayout.value = layoutKey(props.project.layout)
    return
  }
  validationError.value = null
  emit('update', { ...props.project, layout })
}

function requestRemove(traveler: Traveler): void {
  pendingRemove.value = traveler
}

function cancelRemove(): void {
  pendingRemove.value = null
}

function confirmRemove(): void {
  const traveler = pendingRemove.value
  if (traveler !== null) removeTraveler(traveler.id)
  pendingRemove.value = null
}

function removeTraveler(id: string): void {
  const travelers = props.project.travelers.filter((traveler) => traveler.id !== id)
  emit('update', { ...props.project, travelers })
  if (props.selectedId === id) emit('select', travelers[0]?.id ?? null)
}

function moveTraveler(id: string, offset: -1 | 1): void {
  const travelers = [...props.project.travelers]
  const index = travelers.findIndex((traveler) => traveler.id === id)
  const target = index + offset
  if (index < 0 || target < 0 || target >= travelers.length) return
  ;[travelers[index], travelers[target]] = [travelers[target], travelers[index]]
  emit('update', { ...props.project, travelers })
}
</script>

<template>
  <section class="traveler-list">
    <div class="head">
      <div class="head-text">
        <h3 class="title">旅行者名单</h3>
        <p class="summary">
          {{ capacity }} 人 · 已填 {{ project.travelers.length }}
          <span v-if="emptySlots > 0" class="warn">· 空位 {{ emptySlots }}</span>
          <span v-if="incompleteCount > 0" class="warn">· {{ incompleteCount }} 位未完成</span>
        </p>
      </div>
      <button
        type="button"
        class="collapse-button"
        :aria-expanded="listExpanded"
        :aria-controls="listBodyId"
        :aria-label="listExpanded ? '折叠旅行者名单' : '展开旅行者名单'"
        :title="listExpanded ? '折叠旅行者名单' : '展开旅行者名单'"
        @click="listExpanded = !listExpanded"
      >
        <ChevronUp v-if="listExpanded" :size="16" aria-hidden="true" />
        <ChevronDown v-else :size="16" aria-hidden="true" />
      </button>
    </div>

    <div v-show="listExpanded" :id="listBodyId" class="body">
      <div class="grid-row">
        <label class="field">
          <span class="field-label">人数</span>
          <select
            v-model.number="selectedCount"
            class="input"
            aria-label="人数"
            :disabled="busy"
            @change="changeCount"
          >
            <option
              v-for="count in TRAVELER_COUNTS"
              :key="count"
              :value="count"
              :disabled="count < project.travelers.length"
            >
              {{ count }} 人
            </option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">排列</span>
          <select
            v-model="selectedLayout"
            class="input"
            aria-label="排列方式"
            :disabled="busy"
            @change="changeLayout"
          >
            <option
              v-for="layout in layoutOptions"
              :key="layoutKey(layout)"
              :value="layoutKey(layout)"
            >
              {{ layoutLabel(layout) }}
            </option>
          </select>
        </label>
      </div>

      <form class="add-row" @submit.prevent="addTraveler">
        <input
          v-model="newName"
          class="input"
          type="text"
          :maxlength="MAX_TRAVELER_NAME"
          placeholder="旅行者昵称"
          aria-label="旅行者昵称"
          :disabled="busy || pendingTravelerId !== null"
        />
        <button
          type="submit"
          class="add-button"
          :disabled="busy || pendingTravelerId !== null || full || newName.trim() === ''"
        >
          <Plus :size="16" aria-hidden="true" />
          {{ full ? '档位已满' : pendingTravelerId !== null ? '添加中…' : '添加' }}
        </button>
      </form>
      <p v-if="validationError" class="error" role="alert">{{ validationError }}</p>

      <p v-if="project.travelers.length === 0" class="empty">
        还没有旅行者。添加后在中栏为每位旅行者选择七个元素的角色。
      </p>

      <ul v-else class="list">
        <li
          v-for="(traveler, index) in project.travelers"
          :key="traveler.id"
          class="row"
          :class="{ selected: selectedId === traveler.id }"
        >
          <button
            type="button"
            class="select-button"
            :aria-pressed="selectedId === traveler.id"
            @click="emit('select', traveler.id)"
          >
            <img
              v-if="traveler.card"
              class="thumb"
              :src="toCardUrl(projectId, traveler.card)"
              alt=""
            />
            <span v-else class="thumb placeholder" aria-hidden="true"></span>
            <span class="name">{{ traveler.name }}</span>
            <span v-if="missingPicks(traveler).length > 0" class="badge">未完成</span>
          </button>

          <div class="actions">
            <button
              type="button"
              class="icon-button"
              :disabled="busy || index === 0"
              aria-label="上移旅行者"
              @click="moveTraveler(traveler.id, -1)"
            >
              <ArrowUp :size="14" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="busy || index === project.travelers.length - 1"
              aria-label="下移旅行者"
              @click="moveTraveler(traveler.id, 1)"
            >
              <ArrowDown :size="14" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-button"
              :disabled="busy"
              aria-label="删除旅行者"
              @click="requestRemove(traveler)"
            >
              <Trash2 :size="14" aria-hidden="true" />
            </button>
          </div>
        </li>
      </ul>
    </div>

    <ModalDialog
      :open="pendingRemove !== null"
      role="alertdialog"
      labelled-by="remove-traveler-title"
      :width="420"
      @close="cancelRemove"
    >
      <div v-if="pendingRemove" class="confirm">
        <h3 id="remove-traveler-title" class="dialog-title">删除旅行者</h3>
        <p class="dialog-body">
          确定删除旅行者「{{ pendingRemove.name }}」吗？其 UID
          卡与七个元素的选择会一并删除，且无法恢复。
        </p>
        <div class="dialog-actions">
          <button type="button" class="btn" :disabled="busy" @click="cancelRemove">取消</button>
          <button type="button" class="danger" :disabled="busy" @click="confirmRemove">删除</button>
        </div>
      </div>
    </ModalDialog>
  </section>
</template>
<style scoped>
.traveler-list {
  padding: var(--spacing-4);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.head-text {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
}

.collapse-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-2);
  color: var(--color-fg-2);
  cursor: pointer;
  transition:
    background-color 120ms ease-out,
    color 120ms ease-out;
}

.collapse-button:hover {
  background-color: var(--color-bg-3);
  color: var(--color-fg-1);
}

.collapse-button:focus-visible {
  outline: 2px solid var(--color-fg-1);
  outline-offset: 2px;
}

.body {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  min-height: 0;
}

.title {
  margin: 0;
  font-size: var(--text-heading);
  line-height: var(--text-heading--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.summary {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.warn {
  color: var(--color-warn);
}

.error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-err);
}

.add-row {
  display: flex;
  gap: var(--spacing-2);
}

.grid-row {
  display: flex;
  gap: var(--spacing-2);
}

.field {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.field-label {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
}

.input:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.input::placeholder {
  color: var(--color-fg-2);
}

.add-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  height: 32px;
  padding: 0 var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.add-button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.add-button:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.empty {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  max-height: min(280px, 32vh);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.row {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: var(--spacing-1);
  border-radius: var(--radius-sm);
}

.row.selected {
  background-color: var(--color-bg-3);
}

.select-button {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-1);
  border: 0;
  background-color: transparent;
  color: var(--color-fg-2);
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.row.selected .select-button {
  color: var(--color-fg-1);
}

.select-button:hover {
  background-color: var(--color-bg-2);
}

.thumb {
  flex: none;
  width: 40px;
  height: 22px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  background-color: var(--color-bg-0);
}

.thumb.placeholder {
  border: 1px dashed var(--color-border);
}

.name {
  min-width: 0;
  font-size: var(--text-body);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.badge {
  flex: none;
  padding: 0 var(--spacing-2);
  border-radius: 9999px;
  background-color: var(--color-bg-1);
  color: var(--color-warn);
  font-size: var(--text-caption);
  line-height: 18px;
}

.actions {
  flex: none;
  display: none;
  gap: var(--spacing-1);
}

.row:hover .actions,
.row.selected .actions,
.row:focus-within .actions {
  display: flex;
}

.icon-button {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-2);
  color: var(--color-fg-2);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.icon-button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.icon-button:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.confirm {
  padding: var(--spacing-6);
}

.dialog-title {
  margin: 0 0 var(--spacing-2);
  font-size: var(--text-heading);
  line-height: var(--text-heading--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.dialog-body {
  margin: 0 0 var(--spacing-6);
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
  color: var(--color-fg-2);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-2);
}

.btn,
.danger {
  height: 32px;
  padding: 0 var(--spacing-4);
  border-radius: var(--radius-md);
  font-size: var(--text-body);
  cursor: pointer;
}

.btn {
  border: 1px solid var(--color-border);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.btn:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.danger {
  border: 0;
  background-color: var(--color-err);
  color: var(--color-bg-0);
}

.btn:disabled,
.danger:disabled {
  cursor: not-allowed;
  color: var(--color-fg-3);
}

.btn:disabled {
  border-width: 0;
}

.danger:disabled {
  background-color: var(--color-bg-2);
}
</style>
