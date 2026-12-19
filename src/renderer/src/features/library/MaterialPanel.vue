<script setup lang="ts">
import { computed } from 'vue'
import { FolderOpen } from 'lucide-vue-next'
import type { LibrarySnapshot } from '@shared/domain/library'

const props = withDefaults(
  defineProps<{
    library: LibrarySnapshot | null
    root: string | null
    busy: boolean
    error: string | null
    bgm: string | null
    bgmGainDb: number
    primary?: boolean
  }>(),
  { primary: false },
)

const emit = defineEmits<{
  select: []
  'bgm-change': [fileName: string | null]
  'bgm-gain-change': [value: number]
  'open-custom-library': []
}>()

const scan = computed(() => (props.library?.configured ? props.library.clips : null))
const bgmScan = computed(() => (props.library?.configured ? props.library.bgm : null))
const custom = computed(() => props.library?.custom ?? null)
const customAvailable = computed(
  () => custom.value?.characters.filter((character) => character.available).length ?? 0,
)
const customProblems = computed(() => {
  const current = custom.value
  if (current === null) return []
  return current.errors
})

const selectedMissing = computed(
  () =>
    props.bgm !== null &&
    bgmScan.value !== null &&
    bgmScan.value.files.length > 0 &&
    !bgmScan.value.files.some((file) => file.fileName === props.bgm),
)

function onBgmChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  emit('bgm-change', value === '' ? null : value)
}

function onGainChange(event: Event): void {
  emit('bgm-gain-change', Number((event.target as HTMLInputElement).value))
}
</script>

<template>
  <section class="material-panel">
    <h2 class="section-title">素材</h2>

    <template v-if="root === null">
      <p class="hint">
        请选择素材包文件夹，里面需要包含「角色片段 / 角色语音 / 元素动画 / BGM」四个子文件夹。
      </p>
      <button
        type="button"
        :class="
          primary ? 'btn-primary' : 'btn border border-border bg-bg-2 text-fg-1 hover:bg-bg-3'
        "
        :disabled="busy"
        @click="emit('select')"
      >
        <FolderOpen :size="16" aria-hidden="true" />
        选择素材包
      </button>
    </template>

    <template v-else>
      <p class="root font-mono" :title="root">{{ root }}</p>
      <div class="actions">
        <button
          type="button"
          :class="
            primary ? 'btn-primary' : 'btn border border-border bg-bg-2 text-fg-1 hover:bg-bg-3'
          "
          :disabled="busy"
          @click="emit('select')"
        >
          <FolderOpen :size="16" aria-hidden="true" />
          更换素材包
        </button>
        <span v-if="busy" class="hint">正在加载…</span>
      </div>
    </template>

    <div v-if="error" class="message-list">
      <p class="error">{{ error }}</p>
    </div>

    <template v-if="scan">
      <p class="total">合计 {{ scan.total }} 条片段</p>

      <div v-if="scan.errors.length > 0" class="message-list">
        <h3 class="group-title">需要注意（{{ scan.errors.length }}）</h3>
        <ul class="list-none p-0 m-0">
          <li v-for="item in scan.errors" :key="`${item.path}:${item.message}`" class="message-row">
            <span class="dot bg-err" aria-hidden="true"></span>
            <span class="text-fg-1">
              <span class="font-mono break-all">{{ item.path }}</span> — {{ item.message }}
            </span>
          </li>
        </ul>
      </div>
    </template>

    <div class="custom">
      <h3 class="group-title">自定义角色与语音</h3>
      <template v-if="custom">
        <p class="total">
          {{ customAvailable }} / {{ custom.characters.length }} 个角色可用
          <template v-if="custom.retiredCharacters.length > 0">
            · 已删除 {{ custom.retiredCharacters.length }}
          </template>
        </p>
        <p v-if="!custom.writable" class="error">自定义角色暂时无法使用，现有角色不会受到影响。</p>
        <div v-if="customProblems.length > 0" class="message-list">
          <ul class="list-none p-0 m-0">
            <li
              v-for="(item, index) in customProblems"
              :key="`${item.path}:${item.message}:${index}`"
              class="message-row"
            >
              <span class="dot bg-err" aria-hidden="true"></span>
              <span class="text-fg-1">
                <span class="font-mono break-all">{{ item.path }}</span> — {{ item.message }}
              </span>
            </li>
          </ul>
        </div>
      </template>
      <p v-else class="hint">正在加载自定义角色…</p>
      <button
        type="button"
        class="btn border border-border bg-bg-2 text-fg-1 hover:bg-bg-3"
        :disabled="busy"
        @click="emit('open-custom-library')"
      >
        管理自定义角色
      </button>
    </div>

    <div v-if="root !== null" class="bgm">
      <h3 class="group-title">背景音乐</h3>
      <template v-if="bgmScan">
        <template v-if="bgmScan.files.length > 0">
          <select class="select" :value="bgm ?? ''" :disabled="busy" @change="onBgmChange">
            <option value="">不使用背景音乐</option>
            <option v-for="file in bgmScan.files" :key="file.fileName" :value="file.fileName">
              {{ file.fileName }}
            </option>
          </select>
          <label v-if="bgm !== null" class="gain">
            <span>音量</span>
            <input
              type="range"
              min="-40"
              max="0"
              step="1"
              :value="bgmGainDb"
              :disabled="busy"
              @change="onGainChange"
            />
            <span class="font-mono">{{ bgmGainDb }} dB</span>
          </label>
          <p v-if="selectedMissing" class="error">已选的背景音乐不在当前素材包中。</p>
        </template>
        <template v-else>
          <p v-for="item in bgmScan.errors" :key="`${item.path}:${item.message}`" class="error">
            <span class="font-mono break-all">{{ item.path }}</span> — {{ item.message }}
          </p>
        </template>
      </template>
    </div>
  </section>
</template>

<style scoped>
.material-panel {
  padding: var(--spacing-4);
}

.section-title {
  margin: 0 0 var(--spacing-3);
  font-size: var(--text-heading);
  line-height: var(--text-heading--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.root {
  margin: 0 0 var(--spacing-3);
  font-size: var(--text-caption);
  color: var(--color-fg-2);
  word-break: break-all;
  overflow-wrap: anywhere;
}

.actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  margin-bottom: var(--spacing-3);
}

.hint {
  margin: 0 0 var(--spacing-3);
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.total {
  margin: 0 0 var(--spacing-2);
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.message-list {
  margin-bottom: var(--spacing-3);
}

.group-title {
  margin: 0 0 var(--spacing-2);
  font-size: var(--text-caption);
  font-weight: 600;
  color: var(--color-fg-2);
}

.message-row {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-2);
  padding: var(--spacing-1) 0;
  font-size: var(--text-caption);
}

.dot {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 9999px;
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  border-radius: var(--radius-md);
  padding: var(--spacing-2) var(--spacing-4);
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.btn:disabled {
  border-width: 0;
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.btn-primary {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  border-radius: var(--radius-md);
  padding: var(--spacing-2) var(--spacing-4);
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
  font-weight: 500;
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.btn-primary:disabled {
  background-color: var(--color-bg-2);
  color: var(--color-fg-3);
  cursor: not-allowed;
}

.error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-1);
  white-space: pre-wrap;
}

.bgm {
  margin-top: var(--spacing-3);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--color-border);
}

.custom {
  margin-top: var(--spacing-3);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--color-border);
}

.select {
  width: 100%;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  padding: var(--spacing-1) var(--spacing-2);
  font-size: var(--text-caption);
  color: var(--color-fg-1);
}

.gain {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  margin-top: var(--spacing-2);
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.gain input {
  flex: 1;
  min-width: 0;
}
</style>
