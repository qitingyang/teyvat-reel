<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FolderPlus, Pencil, Trash2 } from 'lucide-vue-next'
import ModalDialog from '@renderer/core/ui/ModalDialog.vue'
import { TRAVELER_COUNTS, defaultLayout, layoutLabel } from '@shared/domain/layout'
import { DEFAULT_TRAVELER_COUNT, type ProjectSummary } from '@shared/domain/project'
const props = defineProps<{
  projects: ProjectSummary[]
  busy: boolean
  error: string | null
  settingsError?: string | null
}>()

const emit = defineEmits<{
  open: [id: string]
  create: [name: string, count: number]
  rename: [id: string, name: string]
  remove: [id: string]
}>()

const newName = ref('')
const newCount = ref(DEFAULT_TRAVELER_COUNT)
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const confirmRemoveId = ref<string | null>(null)
const pendingAction = ref<'create' | 'rename' | null>(null)

const locked = computed(() => props.busy || pendingAction.value !== null)

const newCountLayout = computed(() => defaultLayout(newCount.value))

const pendingRemove = computed(
  () => props.projects.find((project) => project.id === confirmRemoveId.value) ?? null,
)

watch(
  () => props.busy,
  (busy, wasBusy) => {
    if (!wasBusy || busy || pendingAction.value === null) return
    if (props.error === null) {
      if (pendingAction.value === 'create') newName.value = ''
      else renamingId.value = null
    }
    pendingAction.value = null
  },
)

function submitCreate(): void {
  const name = newName.value.trim()
  if (name === '' || locked.value) return
  pendingAction.value = 'create'
  emit('create', name, newCount.value)
}

function startRename(project: ProjectSummary): void {
  if (locked.value) return
  renamingId.value = project.id
  renameDraft.value = project.name
}

function submitRename(): void {
  const id = renamingId.value
  const name = renameDraft.value.trim()
  if (id === null || name === '' || locked.value) return
  pendingAction.value = 'rename'
  emit('rename', id, name)
}

function cancelRename(): void {
  if (pendingAction.value === 'rename') return
  renamingId.value = null
}

function requestRemove(project: ProjectSummary): void {
  confirmRemoveId.value = project.id
}

function cancelRemove(): void {
  confirmRemoveId.value = null
}

function confirmRemove(): void {
  const id = confirmRemoveId.value
  if (id !== null) emit('remove', id)
  confirmRemoveId.value = null
}
</script>

<template>
  <section class="project-home">
    <h2 class="title">项目</h2>
    <p class="hint">每个项目保存一套旅行者名单，每位旅行者为七个元素各选一位角色。</p>
    <p v-if="settingsError" class="warning" role="alert">{{ settingsError }}</p>

    <form class="create-row" @submit.prevent="submitCreate">
      <input
        v-model="newName"
        class="input"
        type="text"
        maxlength="40"
        placeholder="新项目名称"
        aria-label="新项目名称"
        :disabled="locked"
      />
      <select v-model.number="newCount" class="input count" aria-label="人数" :disabled="locked">
        <option v-for="count in TRAVELER_COUNTS" :key="count" :value="count">{{ count }} 人</option>
      </select>
      <button type="submit" class="btn-primary" :disabled="locked || newName.trim() === ''">
        <FolderPlus :size="16" aria-hidden="true" />
        {{ pendingAction === 'create' ? '创建中…' : '新建项目' }}
      </button>
    </form>
    <p v-if="newCountLayout" class="hint">
      {{ newCount }} 人默认排列为
      {{ layoutLabel(newCountLayout) }}，进入项目后可以修改人数和排列方式。
    </p>

    <p v-if="error" class="error" role="alert">{{ error }}</p>

    <ul v-if="projects.length > 0" class="list">
      <li v-for="project in projects" :key="project.id" class="row">
        <template v-if="renamingId === project.id">
          <input
            v-model="renameDraft"
            class="input grow"
            type="text"
            maxlength="40"
            aria-label="项目新名称"
            :disabled="locked"
            @keydown.enter.prevent="submitRename"
            @keydown.esc="cancelRename"
          />
          <button
            type="button"
            class="btn"
            :disabled="locked || renameDraft.trim() === ''"
            @click="submitRename"
          >
            {{ pendingAction === 'rename' ? '保存中…' : '保存' }}
          </button>
          <button type="button" class="btn" :disabled="locked" @click="cancelRename">取消</button>
        </template>
        <template v-else>
          <button
            type="button"
            class="open-button"
            :disabled="busy"
            :title="project.error ?? undefined"
            @click="emit('open', project.id)"
          >
            <span class="name">{{ project.name }}</span>
            <span v-if="project.error" class="badge">无法打开</span>
            <span v-else class="meta">
              {{ project.travelerCount }} / {{ project.capacity }} 位旅行者
            </span>
            <span class="meta date">{{ project.updatedAt.slice(0, 10) }}</span>
          </button>
          <button
            type="button"
            class="icon-button"
            :disabled="busy"
            aria-label="重命名项目"
            @click="startRename(project)"
          >
            <Pencil :size="14" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="icon-button"
            :disabled="busy"
            aria-label="删除项目"
            @click="requestRemove(project)"
          >
            <Trash2 :size="14" aria-hidden="true" />
          </button>
        </template>
      </li>
    </ul>
    <p v-else class="empty">还没有项目，输入名称后点「新建项目」。</p>

    <ModalDialog
      :open="pendingRemove !== null"
      role="alertdialog"
      labelled-by="remove-title"
      :width="420"
      @close="cancelRemove"
    >
      <template v-if="pendingRemove">
        <div class="confirm">
          <h3 id="remove-title" class="dialog-title">删除项目</h3>
          <p id="remove-body" class="dialog-body">
            确定删除项目「{{ pendingRemove.name }}」吗？该项目有 {{ pendingRemove.travelerCount }}
            位旅行者，删除后无法恢复。
          </p>
          <div class="dialog-actions">
            <button type="button" class="btn" :disabled="busy" @click="cancelRemove">取消</button>
            <button type="button" class="danger" :disabled="busy" @click="confirmRemove">
              删除
            </button>
          </div>
        </div>
      </template>
    </ModalDialog>
  </section>
</template>
<style scoped>
.project-home {
  max-width: 720px;
  margin: 0 auto;
  padding: var(--spacing-8) var(--spacing-4);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.title {
  margin: 0;
  font-size: var(--text-title);
  line-height: var(--text-title--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.hint {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-fg-2);
}

.create-row {
  display: flex;
  gap: var(--spacing-2);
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

.count {
  flex: none;
  width: 112px;
}

.input:disabled {
  color: var(--color-fg-3);
}

.input::placeholder {
  color: var(--color-fg-2);
}

.grow {
  flex: 1;
}

.error {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-err);
}

.warning {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-warn);
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-1);
}

.open-button {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: var(--spacing-3);
  padding: var(--spacing-1) var(--spacing-2);
  border: 0;
  border-radius: var(--radius-sm);
  background-color: transparent;
  color: var(--color-fg-1);
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.open-button:hover {
  background-color: var(--color-bg-2);
}

.name {
  font-size: var(--text-heading);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.meta {
  flex: none;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.badge {
  flex: none;
  padding: 0 var(--spacing-2);
  border-radius: 9999px;
  background-color: var(--color-bg-2);
  color: var(--color-warn);
  font-size: var(--text-caption);
  line-height: 18px;
}

.date {
  margin-left: auto;
  font-family: var(--font-mono);
}

.empty {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-fg-2);
}

.icon-button {
  flex: none;
  width: 28px;
  height: 28px;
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

.icon-button:hover {
  background-color: var(--color-bg-3);
}

.icon-button:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.danger {
  height: 32px;
  padding: 0 var(--spacing-4);
  border: 0;
  border-radius: var(--radius-md);
  background-color: var(--color-err);
  color: var(--color-bg-0);
  font-size: var(--text-body);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.danger:disabled {
  background-color: var(--color-bg-2);
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.btn,
.btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  height: 32px;
  padding: 0 var(--spacing-4);
  border-radius: var(--radius-md);
  font-size: var(--text-body);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.btn {
  border: 1px solid var(--color-border);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
}

.btn:hover {
  background-color: var(--color-bg-3);
}

.btn:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.btn-primary {
  flex: none;
  border: 0;
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 500;
}

.btn-primary:disabled {
  background-color: var(--color-bg-2);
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
</style>
