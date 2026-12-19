<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { FolderOpen, Pencil, Trash2, X } from 'lucide-vue-next'
import { errorMessage } from '@renderer/app/errors'
import ModalDialog from '@renderer/core/ui/ModalDialog.vue'
import { elementClass } from '@renderer/core/ui/elementStyle'
import {
  DEFAULT_CUSTOM_CHARACTER_ELEMENT,
  MAX_CUSTOM_CHARACTER_NAME,
  type CustomCharacterView,
  type CustomLibrarySnapshot,
} from '@shared/domain/custom-library'
import {
  CHARACTER_ELEMENT_OPTIONS,
  type CharacterElement,
  type LibrarySnapshot,
} from '@shared/domain/library'
import { api } from '@renderer/platform/api'

const props = defineProps<{
  open: boolean
  library: LibrarySnapshot | null
  error: string | null
}>()

const emit = defineEmits<{
  close: []
  updated: [snapshot: LibrarySnapshot]
}>()

type ConfirmAction = 'delete' | 'replaceClip' | 'replaceVoice'

interface PendingConfirm {
  action: ConfirmAction
  character: CustomCharacterView
}

const pending = ref<string | null>(null)
const createName = ref('')
const createElement = ref<CharacterElement>(DEFAULT_CUSTOM_CHARACTER_ELEMENT)
const createError = ref<string | null>(null)
const editingId = ref<string | null>(null)
const editName = ref('')
const editElement = ref<CharacterElement>(DEFAULT_CUSTOM_CHARACTER_ELEMENT)
const rowErrors = ref<Record<string, string>>({})
const pendingConfirm = ref<PendingConfirm | null>(null)

const custom = computed<CustomLibrarySnapshot | null>(() => props.library?.custom ?? null)
const characters = computed(() => custom.value?.characters ?? [])
const writable = computed(() => custom.value?.writable === true)
const busy = computed(() => pending.value !== null)
const writesDisabled = computed(() => busy.value || !writable.value)
const unavailableCount = computed(
  () => characters.value.filter((character) => !character.available).length,
)

const confirmText = computed(() => {
  const current = pendingConfirm.value
  if (current === null) return ''
  const references = current.character.referenceCount
  if (current.action === 'delete') {
    return `确定删除自定义角色「${current.character.name}」吗？当前有 ${references} 个项目正在使用它，删除后这些项目将无法正常导出。`
  }
  if (current.action === 'replaceClip') {
    return `确定替换「${current.character.name}」的片段吗？当前有 ${references} 个项目正在使用该角色，替换后新的预览、试听与导出会使用新片段。`
  }
  return `确定替换「${current.character.name}」的语音吗？当前有 ${references} 个项目正在使用该角色，替换后新的预览、试听与导出会使用新语音。`
})

const confirmLabel = computed(() => {
  const current = pendingConfirm.value
  if (current === null) return ''
  if (current.action === 'delete') return '确认删除'
  return current.action === 'replaceClip' ? '选择新片段' : '选择新语音'
})

watch(
  () => props.open,
  (open) => {
    if (open) return
    pending.value = null
    createName.value = ''
    createElement.value = DEFAULT_CUSTOM_CHARACTER_ELEMENT
    createError.value = null
    editingId.value = null
    rowErrors.value = {}
    pendingConfirm.value = null
  },
)

watch(
  () => props.library,
  () => {
    const activeIds = new Set(characters.value.map((character) => character.id))
    if (editingId.value !== null && !activeIds.has(editingId.value)) editingId.value = null
    if (pendingConfirm.value !== null && !activeIds.has(pendingConfirm.value.character.id)) {
      pendingConfirm.value = null
    }
  },
)

function clearRowError(id: string): void {
  if (!(id in rowErrors.value)) return
  const next = { ...rowErrors.value }
  delete next[id]
  rowErrors.value = next
}

function setRowError(id: string, message: string): void {
  rowErrors.value = { ...rowErrors.value, [id]: message }
}

function formatDuration(value: number | null): string {
  return value === null ? '—' : `${value.toFixed(2)} s`
}

function beginEdit(character: CustomCharacterView): void {
  if (writesDisabled.value) return
  editingId.value = character.id
  editName.value = character.name
  editElement.value = character.element
  clearRowError(character.id)
  pendingConfirm.value = null
}

function cancelEdit(): void {
  editingId.value = null
}

async function createCharacter(): Promise<void> {
  if (writesDisabled.value) return
  createError.value = null
  pending.value = 'create'
  try {
    const snapshot = await api.customLibrary.create(createName.value, createElement.value)
    if (snapshot === null) return
    createName.value = ''
    createElement.value = DEFAULT_CUSTOM_CHARACTER_ELEMENT
    emit('updated', snapshot)
  } catch (cause) {
    createError.value = errorMessage(cause)
  } finally {
    pending.value = null
  }
}

async function saveEdit(character: CustomCharacterView): Promise<void> {
  if (writesDisabled.value) return
  const target = `update:${character.id}`
  pending.value = target
  clearRowError(character.id)
  try {
    const snapshot = await api.customLibrary.update(character.id, editName.value, editElement.value)
    editingId.value = null
    emit('updated', snapshot)
  } catch (cause) {
    setRowError(character.id, errorMessage(cause))
  } finally {
    if (pending.value === target) pending.value = null
  }
}

function requestAction(action: ConfirmAction, character: CustomCharacterView): void {
  if (writesDisabled.value) return
  clearRowError(character.id)
  pendingConfirm.value = { action, character }
}

async function confirmAction(): Promise<void> {
  const current = pendingConfirm.value
  if (current === null || writesDisabled.value) return
  const id = current.character.id
  const target = `${current.action}:${id}`
  pending.value = target
  clearRowError(id)
  try {
    const snapshot =
      current.action === 'delete'
        ? await api.customLibrary.delete(id)
        : current.action === 'replaceClip'
          ? await api.customLibrary.replaceClip(id)
          : await api.customLibrary.replaceVoice(id)
    if (snapshot === null) {
      pendingConfirm.value = null
      return
    }
    pendingConfirm.value = null
    emit('updated', snapshot)
  } catch (cause) {
    pendingConfirm.value = null
    setRowError(id, errorMessage(cause))
  } finally {
    if (pending.value === target) pending.value = null
  }
}
</script>

<template>
  <ModalDialog :open="open" labelled-by="custom-library-title" :width="900" @close="emit('close')">
    <header class="head">
      <div>
        <h2 id="custom-library-title" class="title">自定义角色与语音</h2>
        <p class="subtitle">所有项目共用，不会改动素材包</p>
      </div>
      <button
        type="button"
        class="icon-button"
        aria-label="关闭自定义角色管理"
        @click="emit('close')"
      >
        <X :size="16" aria-hidden="true" />
      </button>
    </header>

    <div class="body">
      <p v-if="error && custom !== null" class="error" role="alert">{{ error }}</p>
      <template v-if="custom === null">
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-else class="hint">正在加载自定义角色…</p>
      </template>

      <template v-else>
        <div v-if="!custom.writable || custom.errors.length > 0" class="alert" role="alert">
          <p v-if="!custom.writable" class="alert-title">
            自定义角色暂时无法使用，目前不能新增、替换或删除角色。现有角色不会受到影响。
          </p>
          <ul v-if="custom.errors.length > 0" class="problem-list">
            <li
              v-for="(item, index) in custom.errors"
              :key="`${item.path}:${item.message}:${index}`"
            >
              <span class="mono">{{ item.path }}</span> — {{ item.message }}
            </li>
          </ul>
        </div>

        <p v-if="custom.retiredCharacters.length > 0" class="hint">
          {{ custom.retiredCharacters.length }}
          个已删除角色会在旧项目中保留原名称，但无法正常导出。
        </p>

        <section class="section">
          <h3 class="section-title">新增自定义角色</h3>
          <p class="hint">
            每个角色需要 1 段 H.264/AVC MP4 片段和 1 条 MP3
            语音；确认后会依次选择这两个文件。所属元素可以不选，默认归入「其他」。
          </p>
          <form class="create-form" @submit.prevent="createCharacter">
            <input
              v-model="createName"
              class="input"
              type="text"
              :placeholder="`角色名称（最多 ${MAX_CUSTOM_CHARACTER_NAME} 个字符）`"
              aria-label="新自定义角色名称"
              :disabled="writesDisabled"
            />
            <select
              v-model="createElement"
              class="select"
              aria-label="新自定义角色所属元素（可选，默认其他）"
              title="所属元素（可选，默认「其他」）"
              :disabled="writesDisabled"
            >
              <option v-for="element in CHARACTER_ELEMENT_OPTIONS" :key="element" :value="element">
                {{ element }}
              </option>
            </select>
            <button type="submit" class="button primary" :disabled="writesDisabled">
              <FolderOpen :size="15" aria-hidden="true" />
              {{ pending === 'create' ? '添加中…' : '选择片段与语音' }}
            </button>
          </form>
          <p v-if="createError" class="error" role="alert">{{ createError }}</p>
        </section>

        <section v-if="pendingConfirm" class="confirm" role="alertdialog" aria-label="确认操作">
          <p class="confirm-text">{{ confirmText }}</p>
          <div class="confirm-actions">
            <button type="button" class="button" :disabled="busy" @click="pendingConfirm = null">
              取消
            </button>
            <button
              type="button"
              class="button"
              :class="pendingConfirm.action === 'delete' ? 'danger' : 'primary'"
              :disabled="writesDisabled"
              @click="confirmAction"
            >
              {{ busy ? '处理中…' : confirmLabel }}
            </button>
          </div>
        </section>

        <section class="section">
          <div class="list-head">
            <h3 class="section-title">角色列表</h3>
            <span class="meta">
              {{ characters.length }} 个角色
              <template v-if="unavailableCount > 0"> · {{ unavailableCount }} 个不可用</template>
            </span>
          </div>

          <p v-if="characters.length === 0" class="empty">
            还没有自定义角色。填写名称后可直接添加，所属元素默认「其他」；按提示选择一段 MP4
            片段和一条 MP3 语音即可。
          </p>

          <ul v-else class="character-list">
            <li
              v-for="character in characters"
              :key="character.id"
              class="character"
              :class="{ unavailable: !character.available }"
            >
              <div v-if="editingId === character.id" class="edit-row">
                <input
                  v-model="editName"
                  class="input"
                  type="text"
                  :aria-label="`编辑${character.name}的名称`"
                  :disabled="busy"
                />
                <select
                  v-model="editElement"
                  class="select"
                  :aria-label="`编辑${character.name}的元素`"
                  :disabled="busy"
                >
                  <option
                    v-for="element in CHARACTER_ELEMENT_OPTIONS"
                    :key="element"
                    :value="element"
                  >
                    {{ element }}
                  </option>
                </select>
                <button
                  type="button"
                  class="button primary"
                  :disabled="busy"
                  @click="saveEdit(character)"
                >
                  {{ pending === `update:${character.id}` ? '保存中…' : '保存' }}
                </button>
                <button type="button" class="button" :disabled="busy" @click="cancelEdit">
                  取消
                </button>
              </div>

              <div v-else class="character-head">
                <div class="identity">
                  <span
                    class="element-dot"
                    :class="elementClass(character.element)"
                    aria-hidden="true"
                  ></span>
                  <strong class="name">{{ character.name }}</strong>
                  <span class="element-tag" :class="elementClass(character.element)">
                    {{ character.element }}
                  </span>
                  <span class="source-tag">自定义</span>
                  <span v-if="!character.available" class="warn-tag">不可用</span>
                </div>
                <span class="meta">{{ character.referenceCount }} 个项目使用</span>
                <div class="row-actions">
                  <button
                    type="button"
                    class="icon-button"
                    :disabled="writesDisabled"
                    :aria-label="`编辑${character.name}`"
                    title="编辑名称与元素"
                    @click="beginEdit(character)"
                  >
                    <Pencil :size="14" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    class="text-button"
                    :disabled="writesDisabled"
                    @click="requestAction('replaceClip', character)"
                  >
                    替换片段
                  </button>
                  <button
                    type="button"
                    class="text-button"
                    :disabled="writesDisabled"
                    @click="requestAction('replaceVoice', character)"
                  >
                    替换语音
                  </button>
                  <button
                    type="button"
                    class="icon-button danger-icon"
                    :disabled="writesDisabled"
                    :aria-label="`删除${character.name}`"
                    title="删除角色"
                    @click="requestAction('delete', character)"
                  >
                    <Trash2 :size="14" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <dl class="media-grid">
                <div class="media-item">
                  <dt>片段</dt>
                  <dd :class="{ invalid: character.clipError !== null }">
                    {{ character.clipError ?? formatDuration(character.clipDuration) }}
                  </dd>
                </div>
                <div class="media-item">
                  <dt>语音</dt>
                  <dd :class="{ invalid: character.voiceError !== null }">
                    {{ character.voiceError ?? formatDuration(character.voiceDuration) }}
                  </dd>
                </div>
              </dl>

              <p v-if="rowErrors[character.id]" class="error row-error" role="alert">
                {{ rowErrors[character.id] }}
              </p>
            </li>
          </ul>
        </section>
      </template>
    </div>

    <footer class="actions">
      <button type="button" class="button" @click="emit('close')">关闭</button>
    </footer>
  </ModalDialog>
</template>

<style scoped>
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--spacing-4);
  padding: var(--spacing-4);
  border-bottom: 1px solid var(--color-border);
}

.title {
  margin: 0;
  font-size: var(--text-title);
  line-height: var(--text-title--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.subtitle {
  margin: var(--spacing-1) 0 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.body {
  min-height: 0;
  overflow: auto;
  padding: var(--spacing-4);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.section {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.section-title {
  margin: 0;
  font-size: var(--text-body);
  font-weight: 600;
  color: var(--color-fg-1);
}

.hint,
.meta {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.create-form,
.edit-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.input,
.select {
  height: 32px;
  padding: 0 var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
}

.input {
  flex: 1;
  min-width: 0;
}

.select {
  flex: none;
  width: 92px;
}

.input:disabled,
.select:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  height: 32px;
  padding: 0 var(--spacing-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-fg-1);
  font-size: var(--text-body);
  cursor: pointer;
}

.button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
}

.button.primary {
  border-color: transparent;
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 500;
}

.button.danger {
  border-color: transparent;
  background-color: var(--color-err);
  color: var(--color-bg-0);
  font-weight: 500;
}

.button:disabled,
.text-button:disabled,
.icon-button:disabled {
  color: var(--color-fg-3);
  cursor: not-allowed;
  opacity: 0.7;
}

.alert {
  padding: var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  color: var(--color-warn);
  font-size: var(--text-caption);
}

.alert-title {
  margin: 0;
}

.problem-list {
  margin: var(--spacing-2) 0 0;
  padding-left: 18px;
}

.problem-list li + li {
  margin-top: var(--spacing-1);
}

.mono {
  font-family: var(--font-mono);
  word-break: break-all;
}

.error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-err);
  white-space: pre-wrap;
}

.confirm {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-4);
  padding: var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
}

.confirm-text {
  margin: 0;
  font-size: var(--text-body);
  line-height: 1.6;
  color: var(--color-fg-1);
}

.confirm-actions {
  flex: none;
  display: flex;
  gap: var(--spacing-2);
}

.list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.empty {
  margin: 0;
  padding: var(--spacing-6) var(--spacing-3);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);
  text-align: center;
  font-size: var(--text-body);
  color: var(--color-fg-2);
}

.character-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.character {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
}

.character.unavailable {
  border-color: var(--color-warn);
}

.character-head,
.edit-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.identity {
  min-width: 0;
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.element-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 9999px;
  background-color: var(--el-accent, var(--color-fg-2));
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-fg-1);
  font-size: var(--text-body);
}

.element-tag,
.source-tag,
.warn-tag {
  flex: none;
  padding: 0 6px;
  border-radius: 9999px;
  font-size: 11px;
  line-height: 18px;
}

.element-tag {
  background-color: var(--el-tint, var(--color-bg-3));
  color: var(--color-fg-1);
}

.source-tag {
  background-color: var(--color-bg-3);
  color: var(--color-fg-2);
}

.warn-tag {
  background-color: var(--color-bg-3);
  color: var(--color-warn);
}

.row-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.text-button {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  cursor: pointer;
}

.text-button:hover:not(:disabled) {
  color: var(--color-fg-1);
  text-decoration: underline;
}

.icon-button {
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-1);
  color: var(--color-fg-2);
  cursor: pointer;
}

.icon-button:hover:not(:disabled) {
  background-color: var(--color-bg-3);
  color: var(--color-fg-1);
}

.danger-icon:hover:not(:disabled) {
  color: var(--color-err);
}

.media-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--spacing-2);
  margin: 0;
}

.media-item {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-2);
  min-width: 0;
  padding: var(--spacing-1) var(--spacing-2);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-1);
  font-size: var(--text-caption);
}

.media-item dt {
  flex: none;
  color: var(--color-fg-2);
}

.media-item dd {
  margin: 0;
  min-width: 0;
  color: var(--color-fg-1);
  word-break: break-word;
}

.media-item dd.invalid {
  color: var(--color-err);
}

.row-error {
  padding: var(--spacing-2);
  border-radius: var(--radius-sm);
  background-color: var(--color-bg-1);
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-2);
  padding: var(--spacing-3) var(--spacing-4);
  border-top: 1px solid var(--color-border);
}
</style>
