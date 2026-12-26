<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { Minus, Plus, RotateCcw, X } from 'lucide-vue-next'
import { toCardUrl } from '@shared/domain/asset-url'
import {
  cardCropCenter,
  cardCropFromView,
  cardCropZoom,
  centeredCardCrop,
  maxCardCropZoom,
  type CardCropPayload,
} from '@shared/domain/card-crop'
import type { CardImageExtension, Traveler } from '@shared/domain/project'
import { errorMessage } from '@renderer/app/errors'
import ModalDialog from '@renderer/core/ui/ModalDialog.vue'

const props = defineProps<{
  open: boolean
  projectId: string
  traveler: Traveler | null
}>()

const emit = defineEmits<{
  close: []
  apply: [travelerId: string, payload: CardCropPayload]
}>()

const titleId = useId()
const sourceName = computed(() => props.traveler?.cardSource ?? props.traveler?.card ?? null)
const loading = ref(false)
const applying = ref(false)
const error = ref<string | null>(null)
const imageUrl = ref<string | null>(null)
const naturalWidth = ref(0)
const naturalHeight = ref(0)
const centerX = ref(0.5)
const centerY = ref(0.5)
const zoom = ref(1)

let objectUrl: string | null = null
let loadVersion = 0
let previewDrag: {
  pointerId: number
  startX: number
  startY: number
  centerX: number
  centerY: number
  width: number
  height: number
  frameWidth: number
  frameHeight: number
} | null = null
let thumbnailPointerId: number | null = null

const ready = computed(
  () => imageUrl.value !== null && naturalWidth.value > 0 && naturalHeight.value > 0,
)
const crop = computed(() =>
  ready.value
    ? cardCropFromView(
        naturalWidth.value,
        naturalHeight.value,
        centerX.value,
        centerY.value,
        zoom.value,
      )
    : centeredCardCrop(16, 9),
)
const maximumZoom = computed(() =>
  ready.value ? maxCardCropZoom(naturalWidth.value, naturalHeight.value) : 1,
)
const zoomPosition = computed(() => {
  if (maximumZoom.value <= 1) return 0
  return (Math.log(zoom.value) / Math.log(maximumZoom.value)) * 100
})
const zoomLabel = computed(() => `${zoom.value.toFixed(1)}×`)
const previewImageStyle = computed(() => ({
  width: `${100 / crop.value.width}%`,
  left: `${(-crop.value.x / crop.value.width) * 100}%`,
  top: `${(-crop.value.y / crop.value.height) * 100}%`,
}))
const thumbnailCropStyle = computed(() => ({
  left: `${crop.value.x * 100}%`,
  top: `${crop.value.y * 100}%`,
  width: `${crop.value.width * 100}%`,
  height: `${crop.value.height * 100}%`,
}))

function revokeImage(): void {
  if (objectUrl !== null) URL.revokeObjectURL(objectUrl)
  objectUrl = null
}

function clearImage(): void {
  revokeImage()
  imageUrl.value = null
  naturalWidth.value = 0
  naturalHeight.value = 0
  error.value = null
  previewDrag = null
  thumbnailPointerId = null
}

function extensionOf(fileName: string): CardImageExtension {
  const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  if (
    extension === '.png' ||
    extension === '.jpg' ||
    extension === '.jpeg' ||
    extension === '.webp'
  ) {
    return extension
  }
  throw new Error('名片图片格式不支持，请重新选择图片。')
}

async function loadSource(version: number): Promise<void> {
  const fileName = sourceName.value
  if (!props.open || props.traveler === null || fileName === null) {
    clearImage()
    return
  }
  clearImage()
  loading.value = true
  const nextUrl = toCardUrl(props.projectId, fileName)
  let nextObjectUrl: string | null = null
  try {
    const response = await fetch(nextUrl)
    if (!response.ok) throw new Error('找不到名片原图，请重新选择图片。')
    const blob = await response.blob()
    nextObjectUrl = URL.createObjectURL(blob)
    const image = new Image()
    image.src = nextObjectUrl
    await image.decode()
    if (version !== loadVersion || !props.open) {
      URL.revokeObjectURL(nextObjectUrl)
      return
    }
    objectUrl = nextObjectUrl
    imageUrl.value = nextObjectUrl
    naturalWidth.value = image.naturalWidth
    naturalHeight.value = image.naturalHeight
    const saved = props.traveler.cardCrop
    const initial =
      saved === undefined
        ? centeredCardCrop(image.naturalWidth, image.naturalHeight)
        : cardCropFromView(
            image.naturalWidth,
            image.naturalHeight,
            cardCropCenter(saved).x,
            cardCropCenter(saved).y,
            cardCropZoom(saved, image.naturalWidth, image.naturalHeight),
          )
    const center = cardCropCenter(initial)
    zoom.value = cardCropZoom(initial, image.naturalWidth, image.naturalHeight)
    centerX.value = center.x
    centerY.value = center.y
  } catch (cause) {
    if (nextObjectUrl !== null) URL.revokeObjectURL(nextObjectUrl)
    if (version !== loadVersion || !props.open) return
    clearImage()
    error.value = errorMessage(cause, '名片原图无法读取，请重新选择图片。')
  } finally {
    if (version === loadVersion) loading.value = false
  }
}

watch(
  [() => props.open, () => props.projectId, sourceName],
  ([open]) => {
    loadVersion += 1
    const version = loadVersion
    applying.value = false
    if (open) void loadSource(version)
    else clearImage()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  loadVersion += 1
  clearImage()
})

function setCenter(nextCenterX: number, nextCenterY: number): void {
  const next = cardCropFromView(
    naturalWidth.value,
    naturalHeight.value,
    nextCenterX,
    nextCenterY,
    zoom.value,
  )
  const center = cardCropCenter(next)
  centerX.value = center.x
  centerY.value = center.y
}

function setZoom(nextZoom: number, anchorX = 0.5, anchorY = 0.5): void {
  if (!ready.value) return
  const next = Math.min(maximumZoom.value, Math.max(1, nextZoom))
  const current = crop.value
  const imageX = current.x + current.width * anchorX
  const imageY = current.y + current.height * anchorY
  const centered = cardCropFromView(naturalWidth.value, naturalHeight.value, 0.5, 0.5, next)
  const nextCenterX = imageX + (0.5 - anchorX) * centered.width
  const nextCenterY = imageY + (0.5 - anchorY) * centered.height
  zoom.value = next
  setCenter(nextCenterX, nextCenterY)
}

function resetCrop(): void {
  zoom.value = 1
  centerX.value = 0.5
  centerY.value = 0.5
}

function retryLoad(): void {
  loadVersion += 1
  void loadSource(loadVersion)
}

function onPreviewWheel(event: WheelEvent): void {
  if (!ready.value) return
  const frame = event.currentTarget
  if (!(frame instanceof HTMLElement)) return
  const rect = frame.getBoundingClientRect()
  const anchorX = (event.clientX - rect.left) / rect.width
  const anchorY = (event.clientY - rect.top) / rect.height
  setZoom(zoom.value * Math.exp(-event.deltaY * 0.0015), anchorX, anchorY)
}

function onPreviewPointerDown(event: PointerEvent): void {
  if (!ready.value || applying.value || event.button !== 0) return
  const frame = event.currentTarget
  if (!(frame instanceof HTMLElement)) return
  frame.setPointerCapture(event.pointerId)
  const current = crop.value
  previewDrag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    centerX: centerX.value,
    centerY: centerY.value,
    width: current.width,
    height: current.height,
    frameWidth: frame.clientWidth,
    frameHeight: frame.clientHeight,
  }
}

function onPreviewPointerMove(event: PointerEvent): void {
  if (previewDrag === null || previewDrag.pointerId !== event.pointerId) return
  const deltaX = ((event.clientX - previewDrag.startX) / previewDrag.frameWidth) * previewDrag.width
  const deltaY =
    ((event.clientY - previewDrag.startY) / previewDrag.frameHeight) * previewDrag.height
  setCenter(previewDrag.centerX - deltaX, previewDrag.centerY - deltaY)
}

function finishPreviewDrag(event: PointerEvent): void {
  if (previewDrag?.pointerId !== event.pointerId) return
  previewDrag = null
}

function onPreviewKeydown(event: KeyboardEvent): void {
  if (!ready.value) return
  const step = event.shiftKey ? 0.05 : 0.015
  if (event.key === 'ArrowLeft') setCenter(centerX.value - step * crop.value.width, centerY.value)
  else if (event.key === 'ArrowRight') {
    setCenter(centerX.value + step * crop.value.width, centerY.value)
  } else if (event.key === 'ArrowUp')
    setCenter(centerX.value, centerY.value - step * crop.value.height)
  else if (event.key === 'ArrowDown') {
    setCenter(centerX.value, centerY.value + step * crop.value.height)
  } else if (event.key === '+' || event.key === '=') setZoom(zoom.value * 1.15)
  else if (event.key === '-') setZoom(zoom.value / 1.15)
  else return
  event.preventDefault()
}

function onZoomInput(event: Event): void {
  if (!(event.target instanceof HTMLInputElement)) return
  if (maximumZoom.value <= 1) return
  const position = Number(event.target.value) / 100
  setZoom(Math.exp(position * Math.log(maximumZoom.value)))
}

function placeThumbnail(event: PointerEvent): void {
  const frame = event.currentTarget
  if (!(frame instanceof HTMLElement)) return
  const rect = frame.getBoundingClientRect()
  const pointX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  const pointY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  const next = cardCropFromView(naturalWidth.value, naturalHeight.value, pointX, pointY, zoom.value)
  const center = cardCropCenter(next)
  centerX.value = center.x
  centerY.value = center.y
}

function onThumbnailPointerDown(event: PointerEvent): void {
  if (!ready.value || applying.value || event.button !== 0) return
  const frame = event.currentTarget
  if (!(frame instanceof HTMLElement)) return
  frame.setPointerCapture(event.pointerId)
  thumbnailPointerId = event.pointerId
  placeThumbnail(event)
}

function onThumbnailPointerMove(event: PointerEvent): void {
  if (thumbnailPointerId === event.pointerId) placeThumbnail(event)
}

function finishThumbnailDrag(event: PointerEvent): void {
  if (thumbnailPointerId === event.pointerId) thumbnailPointerId = null
}

function mimeTypeFor(extension: CardImageExtension): string {
  if (extension === '.png') return 'image/png'
  if (extension === '.webp') return 'image/webp'
  return 'image/jpeg'
}

async function encodedCrop(extension: CardImageExtension): Promise<Blob> {
  if (imageUrl.value === null) throw new Error('名片原图还没有准备好，请稍后再试。')
  const image = new Image()
  image.src = imageUrl.value
  await image.decode()
  const current = crop.value
  const outputWidth = Math.max(1, Math.round(current.width * naturalWidth.value))
  const outputHeight = Math.max(1, Math.round((outputWidth * 9) / 16))
  const canvas = document.createElement('canvas')
  canvas.width = outputWidth
  canvas.height = outputHeight
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('当前设备无法完成名片裁剪，请稍后再试。')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  if (extension === '.jpg' || extension === '.jpeg') {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, outputWidth, outputHeight)
  }
  context.drawImage(
    image,
    current.x * naturalWidth.value,
    current.y * naturalHeight.value,
    current.width * naturalWidth.value,
    current.height * naturalHeight.value,
    0,
    0,
    outputWidth,
    outputHeight,
  )
  const mimeType = mimeTypeFor(extension)
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, mimeType, mimeType === 'image/png' ? undefined : 0.95)
  })
  if (blob === null) throw new Error('裁剪后的名片无法生成，请重新裁剪。')
  return blob
}

async function applyCrop(): Promise<void> {
  const traveler = props.traveler
  const fileName = sourceName.value
  if (!ready.value || traveler === null || fileName === null || applying.value) return
  const version = loadVersion
  applying.value = true
  error.value = null
  try {
    const extension = extensionOf(fileName)
    const blob = await encodedCrop(extension)
    if (!props.open || version !== loadVersion) return
    const data = new Uint8Array(await blob.arrayBuffer())
    emit('apply', traveler.id, {
      sourceName: fileName,
      crop: { ...crop.value },
      extension,
      data,
    })
  } catch (cause) {
    if (version === loadVersion) {
      error.value = errorMessage(cause, '名片裁剪失败，请重试。')
    }
  } finally {
    if (version === loadVersion) applying.value = false
  }
}
</script>

<template>
  <ModalDialog :open="open" :labelled-by="titleId" :width="920" @close="emit('close')">
    <div class="dialog">
      <header class="head">
        <div>
          <h2 :id="titleId" class="title">裁剪名片</h2>
          <p class="subtitle">从原图中选择要在视频里显示的区域。</p>
        </div>
        <button type="button" class="icon-button ghost" aria-label="关闭" @click="emit('close')">
          <X :size="18" aria-hidden="true" />
        </button>
      </header>

      <div v-if="loading" class="state">正在读取原图…</div>
      <div v-else-if="!ready && error" class="state error" role="alert">
        <span>{{ error }}</span>
        <button type="button" class="button" @click="retryLoad">重试</button>
      </div>
      <div v-else-if="ready" class="workspace">
        <section class="preview-section" aria-label="裁剪预览">
          <div
            class="preview-frame"
            tabindex="0"
            aria-label="裁剪预览，可拖动或使用方向键调整位置"
            @wheel.prevent="onPreviewWheel"
            @pointerdown="onPreviewPointerDown"
            @pointermove="onPreviewPointerMove"
            @pointerup="finishPreviewDrag"
            @pointercancel="finishPreviewDrag"
            @keydown="onPreviewKeydown"
          >
            <img
              class="preview-image"
              :src="imageUrl ?? undefined"
              :style="previewImageStyle"
              alt=""
              draggable="false"
            />
            <span class="preview-frame-line" aria-hidden="true"></span>
          </div>
          <p class="hint">拖动图片调整位置，滚轮缩放；也可以用方向键微调。</p>
          <div class="zoom-row">
            <button
              type="button"
              class="icon-button"
              aria-label="缩小"
              :disabled="zoom <= 1"
              @click="setZoom(zoom / 1.15)"
            >
              <Minus :size="16" aria-hidden="true" />
            </button>
            <input
              class="zoom-slider"
              type="range"
              min="0"
              max="100"
              step="0.1"
              :value="zoomPosition"
              :disabled="maximumZoom <= 1"
              aria-label="裁剪缩放"
              @input="onZoomInput"
            />
            <button
              type="button"
              class="icon-button"
              aria-label="放大"
              :disabled="zoom >= maximumZoom"
              @click="setZoom(zoom * 1.15)"
            >
              <Plus :size="16" aria-hidden="true" />
            </button>
            <span class="zoom-value">{{ zoomLabel }}</span>
          </div>
          <p v-if="error" class="inline-error" role="alert">{{ error }}</p>
        </section>

        <aside class="source-section">
          <div class="section-label">完整原图</div>
          <div class="thumbnail-shell">
            <div
              class="thumbnail-frame"
              @pointerdown="onThumbnailPointerDown"
              @pointermove="onThumbnailPointerMove"
              @pointerup="finishThumbnailDrag"
              @pointercancel="finishThumbnailDrag"
            >
              <img class="thumbnail-image" :src="imageUrl ?? undefined" alt="" draggable="false" />
              <span class="thumbnail-crop" :style="thumbnailCropStyle" aria-hidden="true"></span>
            </div>
          </div>
          <p class="hint">点击或拖动完整原图，可快速定位裁剪区域。</p>
          <p class="keep-note">原图会保留，裁剪结果另存一份，不会覆盖原图。</p>
        </aside>
      </div>

      <footer class="actions">
        <button type="button" class="button" :disabled="!ready || applying" @click="resetCrop">
          <RotateCcw :size="15" aria-hidden="true" />
          恢复默认
        </button>
        <span class="spacer"></span>
        <button type="button" class="button" :disabled="applying" @click="emit('close')">
          取消
        </button>
        <button
          type="button"
          class="button primary"
          :disabled="!ready || applying"
          @click="applyCrop"
        >
          {{ applying ? '正在处理…' : '应用裁剪' }}
        </button>
      </footer>
    </div>
  </ModalDialog>
</template>

<style scoped>
.dialog {
  display: flex;
  min-height: 0;
  flex-direction: column;
}

.head,
.actions {
  flex: none;
  display: flex;
  align-items: center;
}

.head {
  justify-content: space-between;
  gap: var(--spacing-4);
  padding: var(--spacing-5) var(--spacing-6) var(--spacing-3);
}

.title {
  margin: 0;
  color: var(--color-fg-1);
  font-size: var(--text-title);
  font-weight: 600;
}

.subtitle,
.hint,
.keep-note {
  margin: 0;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
}

.subtitle {
  margin-top: var(--spacing-1);
}

.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
  gap: var(--spacing-6);
  min-height: 0;
  overflow: auto;
  padding: 0 var(--spacing-6) var(--spacing-4);
}

.preview-section,
.source-section {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--spacing-3);
}

.preview-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: var(--radius-md);
  background-color: var(--color-bg-0);
  cursor: grab;
  touch-action: none;
  user-select: none;
  outline: none;
}

.preview-frame:active {
  cursor: grabbing;
}

.preview-frame:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

.preview-image {
  position: absolute;
  max-width: none;
  height: auto;
  pointer-events: none;
}

.preview-frame-line {
  position: absolute;
  inset: 0;
  border: 1px solid rgb(255 255 255 / 45%);
  border-radius: inherit;
  pointer-events: none;
}

.hint {
  line-height: 1.5;
}

.zoom-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.zoom-slider {
  min-width: 0;
  flex: 1;
  accent-color: var(--color-primary);
}

.zoom-value {
  width: 44px;
  color: var(--color-fg-2);
  font-size: var(--text-caption);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.section-label {
  color: var(--color-fg-1);
  font-size: var(--text-caption);
  font-weight: 600;
}

.thumbnail-shell {
  display: flex;
  min-height: 180px;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: var(--spacing-3);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-0);
}

.thumbnail-frame {
  position: relative;
  display: inline-block;
  overflow: hidden;
  line-height: 0;
  cursor: crosshair;
  touch-action: none;
}

.thumbnail-image {
  display: block;
  width: auto;
  height: auto;
  max-width: 190px;
  max-height: 240px;
  pointer-events: none;
  user-select: none;
}

.thumbnail-crop {
  position: absolute;
  border: 2px solid #fff;
  box-shadow: 0 0 0 9999px rgb(0 0 0 / 45%);
  pointer-events: none;
}

.keep-note {
  padding: var(--spacing-3);
  border-radius: var(--radius-md);
  background-color: var(--color-bg-2);
  line-height: 1.55;
}

.state {
  display: flex;
  min-height: 280px;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-3);
  padding: var(--spacing-6);
  color: var(--color-fg-2);
  font-size: var(--text-body);
}

.state.error,
.inline-error {
  color: var(--color-err);
}

.inline-error {
  margin: 0;
  font-size: var(--text-caption);
}

.actions {
  gap: var(--spacing-2);
  padding: var(--spacing-3) var(--spacing-6) var(--spacing-5);
  border-top: 1px solid var(--color-border-subtle);
}

.spacer {
  flex: 1;
}

@media (max-width: 720px) {
  .workspace {
    grid-template-columns: 1fr;
  }

  .thumbnail-shell {
    min-height: 140px;
  }
}
</style>
