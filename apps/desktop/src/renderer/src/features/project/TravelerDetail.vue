<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { Crop, ImagePlus, Square, Volume2, VolumeX } from 'lucide-vue-next'
import type { CardCropPayload } from '@shared/domain/card-crop'
import { isCustomCharacterKey, type CustomLibrarySnapshot } from '@shared/domain/custom-library'
import {
  ELEMENTS,
  buildVoiceIndex,
  type ClipRef,
  type Element,
  type VoiceCatalog,
  type VoiceRef,
} from '@shared/domain/library'
import { MAX_TRAVELER_NAME, missingPicks, type Project } from '@shared/domain/project'
import { toCardUrl, toMediaAssetKey, toVoiceUrl } from '@shared/domain/asset-url'
import { elementClass } from '@renderer/core/ui/elementStyle'
import CardCropDialog from './CardCropDialog.vue'
import CharacterPicker from './CharacterPicker.vue'
import { formatCharacterLabel } from './character-picker'

const props = defineProps<{
  projectId: string
  project: Project
  selectedId: string | null
  clips: ClipRef[]
  customLibrary: CustomLibrarySnapshot | null
  voice: VoiceCatalog | null
  voiceConfigured: boolean
  voiceError: string | null
  busy: boolean
}>()

const emit = defineEmits<{
  update: [project: Project]
  selectCard: [travelerId: string]
  applyCardCrop: [travelerId: string, payload: CardCropPayload]
}>()

const traveler = computed(
  () => props.project.travelers.find((item) => item.id === props.selectedId) ?? null,
)
const missingReasons = computed(() => {
  const current = traveler.value
  if (current === null) return []
  const reasons: string[] = []
  if (current.card === null) reasons.push('未选择名片')
  const missing = missingPicks(current).length
  if (missing > 0) reasons.push(`还有 ${missing} 个元素未选择`)
  return reasons
})
const croppingId = ref<string | null>(null)
const croppingTraveler = computed(
  () => props.project.travelers.find((item) => item.id === croppingId.value) ?? null,
)

function openCardCrop(travelerId: string): void {
  if (props.busy) return
  croppingId.value = travelerId
}

function applyCardCrop(travelerId: string, payload: CardCropPayload): void {
  croppingId.value = null
  emit('applyCardCrop', travelerId, payload)
}

const voiceIndex = computed(() => buildVoiceIndex(props.voice))

const allClips = computed(() => props.clips)

const clipTotal = computed(() => new Set(allClips.value.map((clip) => clip.key)).size)

const voicelessKeys = computed(() => {
  const keys = new Set<string>()
  for (const clip of allClips.value) {
    if (!voiceIndex.value.has(clip.key)) {
      keys.add(clip.key)
    }
  }
  return keys
})

const missingVoiceNames = computed(() => {
  const names: string[] = []
  if (clipTotal.value === 0) return names
  for (const clip of allClips.value) {
    if (!voiceIndex.value.has(clip.key)) {
      names.push(`${clip.nativeElement}·${clip.character}`)
    }
  }
  return names
})

const extraVoiceNames = computed(() => {
  const names: string[] = []
  if (clipTotal.value === 0 || props.voice === null) return names

  const clipKeys = new Set<string>()
  for (const clip of allClips.value) {
    clipKeys.add(clip.key)
  }
  for (const group of props.voice.groups) {
    for (const voice of group.voices) {
      if (!clipKeys.has(voice.key)) {
        names.push(`${group.element}·${voice.character}`)
      }
    }
  }
  return names
})

const voiceSummary = computed(() => {
  const voice = props.voice
  if (voice === null) return '暂时无法加载角色语音'
  if (!props.voiceConfigured) return '还没有选择素材包，暂时无法试听语音。请在设置中选择素材包。'
  if (voice.total === 0) return '素材包的「角色语音」文件夹中没有找到 MP3 文件。'

  const base = `已找到 ${voice.total} 个角色的语音`
  if (clipTotal.value === 0) return base
  return missingVoiceNames.value.length === 0 ? `${base}，全部可用` : `${base}，部分角色缺少语音`
})

const voiceProblems = computed(() => {
  if (props.voiceError !== null) return [props.voiceError]
  if (props.voice === null) return []
  return props.voice.errors.map((item) =>
    item.path === '' ? item.message : `${item.path}：${item.message}`,
  )
})

const audio = new Audio()
audio.preload = 'none'
const playingKey = ref<string | null>(null)
const playError = ref<string | null>(null)
let playingLabel = ''
let playingCustom = false

audio.addEventListener('ended', () => {
  playingKey.value = null
  playingLabel = ''
  playingCustom = false
})

audio.addEventListener('error', () => {
  if (playingKey.value === null) return
  const label = playingLabel
  const custom = playingCustom
  playingKey.value = null
  playingLabel = ''
  playingCustom = false
  playError.value = custom
    ? `自定义角色「${label}」的语音无法播放，请在自定义角色管理中替换素材`
    : `角色「${label}」的语音无法播放，请检查素材包中的语音文件`
})

function previewNames(names: string[]): string {
  const head = names.slice(0, 8).join('、')
  return names.length > 8 ? `${head} 等 ${names.length} 个` : head
}

function pickedKey(element: Element): string {
  if (traveler.value === null) return ''
  return (traveler.value.picks[element] ?? '').trim()
}

function voiceOf(clip: ClipRef): VoiceRef | null {
  return voiceIndex.value.get(clip.key) ?? null
}

function pickedClip(element: Element): ClipRef | null {
  const characterKey = pickedKey(element)
  if (characterKey === '') return null
  return allClips.value.find((clip) => clip.key === characterKey) ?? null
}

function selectedVoice(element: Element): VoiceRef | null {
  const clip = pickedClip(element)
  return clip === null ? null : voiceOf(clip)
}

function isPlaying(element: Element): boolean {
  const clip = pickedClip(element)
  if (clip === null) return false
  const voice = voiceOf(clip)
  return voice !== null && playingKey.value === toMediaAssetKey(voice.source, 'voice')
}

function voiceButtonTitle(element: Element): string {
  const clip = pickedClip(element)
  if (clip === null) {
    const characterKey = pickedKey(element)
    const label = formatCharacterLabel(characterKey, allClips.value, props.customLibrary)
    return isCustomCharacterKey(characterKey)
      ? `${label}，无法试听语音`
      : `所选角色「${label}」素材不可用，无法试听语音`
  }
  if (selectedVoice(element) === null) {
    return isCustomCharacterKey(clip.key)
      ? `自定义角色「${clip.character}」的语音不可用，请替换素材`
      : `${clip.character}没有语音素材`
  }
  return isPlaying(element) ? '停止试听' : '试听语音'
}

function stopVoice(): void {
  playingKey.value = null
  playingLabel = ''
  playingCustom = false
  playError.value = null
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
}

function toggleVoice(element: Element): void {
  const clip = pickedClip(element)
  if (clip === null) return
  const voice = voiceOf(clip)
  if (voice === null) return
  const voiceKey = toMediaAssetKey(voice.source, 'voice')

  if (playingKey.value === voiceKey) {
    stopVoice()
    return
  }

  stopVoice()
  audio.src = toVoiceUrl(voice.source)
  playingKey.value = voiceKey
  playingLabel = clip.character
  playingCustom = isCustomCharacterKey(clip.key)
  void audio.play().catch(() => {
    if (playingKey.value !== voiceKey) return
    playingKey.value = null
    playingLabel = ''
    playingCustom = false
    playError.value = isCustomCharacterKey(clip.key)
      ? `无法播放自定义角色「${clip.character}」的语音，请在自定义角色管理中替换素材`
      : `无法播放 ${clip.character} 的语音`
  })
}

watch(
  () => props.selectedId,
  () => stopVoice(),
)
watch(
  () => traveler.value?.picks,
  () => stopVoice(),
  { deep: true },
)
onBeforeUnmount(stopVoice)

function renameTraveler(id: string, event: Event): void {
  const input = event.target
  if (!(input instanceof HTMLInputElement)) return
  const current = props.project.travelers.find((item) => item.id === id)
  if (current === undefined) return

  const name = input.value.trim().slice(0, MAX_TRAVELER_NAME).trim()
  if (name === '') {
    input.value = current.name
    return
  }
  input.value = name
  if (name === current.name) return

  const travelers = props.project.travelers.map((item) =>
    item.id === id ? { ...item, name } : item,
  )
  emit('update', { ...props.project, travelers })
}

function setPick(id: string, element: Element, character: string): void {
  const travelers = props.project.travelers.map((item) =>
    item.id === id ? { ...item, picks: { ...item.picks, [element]: character } } : item,
  )
  emit('update', { ...props.project, travelers })
}
</script>

<template>
  <section v-if="traveler" class="detail">
    <header class="head">
      <h2 class="title">旅行者设置</h2>
      <p v-if="missingReasons.length > 0" class="warn">未完成：{{ missingReasons.join('，') }}</p>
      <p v-else class="ok">设置已完成</p>
    </header>

    <div class="voice-status">
      <p class="voice-summary">{{ voiceSummary }}</p>
      <p v-for="problem in voiceProblems" :key="problem" class="voice-problem">{{ problem }}</p>
      <p
        v-if="voiceConfigured && voice && voice.total > 0 && missingVoiceNames.length > 0"
        class="voice-warn"
      >
        缺少语音：{{ previewNames(missingVoiceNames) }}
      </p>
      <p
        v-if="voiceConfigured && voice && voice.total > 0 && extraVoiceNames.length > 0"
        class="voice-warn"
      >
        没有对应角色的语音：{{ previewNames(extraVoiceNames) }}
      </p>
      <p v-if="playError" class="voice-error" role="alert">{{ playError }}</p>
    </div>

    <div class="field">
      <label class="label" for="traveler-name">旅行者昵称</label>
      <input
        id="traveler-name"
        class="input"
        type="text"
        :value="traveler.name"
        :maxlength="MAX_TRAVELER_NAME"
        :disabled="busy"
        @change="renameTraveler(traveler.id, $event)"
      />
    </div>

    <div class="field">
      <span class="label">名片（必填）</span>
      <div class="card-row">
        <img
          v-if="traveler.card"
          class="card-preview"
          :src="toCardUrl(projectId, traveler.card)"
          alt="名片预览"
        />
        <div v-else class="card-preview placeholder" aria-hidden="true"></div>
        <div class="card-controls">
          <div class="card-actions">
            <button
              type="button"
              class="btn"
              :disabled="busy"
              @click="emit('selectCard', traveler.id)"
            >
              <ImagePlus :size="16" aria-hidden="true" />
              {{ traveler.card === null ? '选择名片' : '更换名片' }}
            </button>
            <button
              v-if="traveler.card"
              type="button"
              class="btn"
              :disabled="busy"
              @click="openCardCrop(traveler.id)"
            >
              <Crop :size="16" aria-hidden="true" />
              裁剪
            </button>
          </div>
          <p v-if="traveler.cardSource" class="card-note">已保留原图，可随时重新裁剪。</p>
        </div>
      </div>
    </div>

    <div class="field">
      <span class="label">各元素选择</span>
      <ul class="picks">
        <li v-for="element in ELEMENTS" :key="element" class="pick" :class="elementClass(element)">
          <span class="bar" aria-hidden="true"></span>
          <span class="pick-label">{{ element }}</span>
          <CharacterPicker
            :element="element"
            :model-value="traveler.picks[element]"
            :clips="allClips"
            :custom-library="customLibrary"
            :voiceless="voicelessKeys"
            :disabled="busy || allClips.length === 0"
            @update:model-value="setPick(traveler.id, element, $event)"
          />
          <button
            v-if="traveler.picks[element] !== ''"
            type="button"
            class="icon-button voice-button"
            :class="{ playing: isPlaying(element) }"
            :disabled="busy || selectedVoice(element) === null"
            :title="voiceButtonTitle(element)"
            :aria-label="voiceButtonTitle(element)"
            @click="toggleVoice(element)"
          >
            <VolumeX v-if="selectedVoice(element) === null" :size="14" aria-hidden="true" />
            <Square v-else-if="isPlaying(element)" :size="14" aria-hidden="true" />
            <Volume2 v-else :size="14" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <p v-if="missingPicks(traveler).length > 0" class="warn">
        尚未选择：{{ missingPicks(traveler).join('、') }}
      </p>
    </div>
  </section>

  <div v-else class="empty">
    <p class="empty-title">旅行者设置</p>
    <p class="empty-hint">在左栏选择一位旅行者，或先添加旅行者。</p>
  </div>

  <CardCropDialog
    :open="croppingTraveler !== null"
    :project-id="projectId"
    :traveler="croppingTraveler"
    @close="croppingId = null"
    @apply="applyCardCrop"
  />
</template>
<style scoped>
.detail {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
  max-width: 640px;
}

.head {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.voice-status {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  padding: var(--spacing-2) var(--spacing-3);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-1);
}

.voice-summary {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-fg-1);
}

.voice-problem,
.voice-warn,
.voice-error {
  margin: 0;
  font-size: var(--text-caption);
  color: var(--color-warn);
}

.voice-error {
  color: var(--color-err);
}

.title {
  margin: 0;
  font-size: var(--text-title);
  line-height: var(--text-title--line-height);
  font-weight: 600;
  color: var(--color-fg-1);
}

.warn {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-warn);
}

.ok {
  margin: 0;
  font-size: var(--text-body);
  color: var(--color-ok);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.label {
  font-size: var(--text-caption);
  color: var(--color-fg-2);
}

.input {
  flex: none;
  width: 240px;
}

.card-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-4);
}

.card-controls {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-2);
}

.card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
}

.card-note {
  margin: 0;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.card-preview {
  flex: none;
  width: 160px;
  height: 90px;
  border-radius: var(--radius-sm);
  object-fit: cover;
  background-color: var(--color-bg-0);
}

.card-preview.placeholder {
  border: 1px dashed var(--color-border);
}

.picks {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--spacing-2);
}

.pick {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.bar {
  flex: none;
  width: 3px;
  height: 28px;
  border-radius: 1px;
  background-color: var(--el-tint);
}

.pick-label {
  flex: none;
  font-size: var(--text-body);
  color: var(--color-fg-1);
}

.voice-button.playing {
  border-color: transparent;
  background-color: var(--color-primary);
  color: var(--color-on-primary);
}

.voice-button.playing:hover:not(:disabled) {
  border-color: transparent;
  background-color: var(--color-primary-hover);
  color: var(--color-on-primary);
}

.empty {
  height: 100%;
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  border: 1px dashed var(--color-border-subtle);
  border-radius: var(--radius-lg);
  background-color: var(--color-bg-1);
  text-align: center;
}
</style>
