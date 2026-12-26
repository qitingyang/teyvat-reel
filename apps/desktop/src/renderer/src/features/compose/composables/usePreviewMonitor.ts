import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import {
  CELL_WIDTH,
  type Timeline,
  type TimelineBatch,
  type TimelineCell,
  type TimelineSection,
} from '@shared/domain/composition'
import { toMediaAssetKey } from '@shared/domain/asset-url'
import { progressFrame, type ProgressBarPlacement } from '@shared/domain/progress-bar'
import { loadCardImage } from '@renderer/core/render/cards'
import { exportSize, locate, renderFrame, type FrameSource } from '@renderer/core/render/compositor'
import { toDrawableFrame } from '@renderer/core/render/frames'
import { loadProgressBarFont } from '@renderer/core/render/progress-bar'
import { createFrameSources, type FrameSources } from '@renderer/core/render/sources'
import {
  effectivePreviewScale,
  previewRenderSize,
  type PreviewQualityScale,
} from '../model/preview-quality'
import { formatSeconds } from '../model/format'
import { errorMessage } from '@renderer/app/errors'

const FINISHED_PRELOAD_SECONDS = 2.5

interface PreviewMonitorOptions {
  timeline: Readonly<Ref<Timeline>>
  timelineRevision: Readonly<Ref<number>>
  playheadSeconds: Readonly<Ref<number>>
  previewQuality: Readonly<Ref<PreviewQualityScale>>
  progressBarPlacement: Readonly<Ref<ProgressBarPlacement>>
  canvas: Readonly<Ref<HTMLCanvasElement | null>>
}

export function usePreviewMonitor(options: PreviewMonitorOptions) {
  const {
    timeline,
    timelineRevision,
    playheadSeconds,
    previewQuality,
    progressBarPlacement,
    canvas,
  } = options
  const monitorBusy = ref(false)
  const monitorError = ref<string | null>(null)
  const cards = new Map<string, ImageBitmap | null>()
  const cardLoading = new Set<string>()
  const finishedFrames = new Map<string, FrameSource>()
  const finishedAttempted = new Set<string>()
  const finishedLoading = new Map<string, Promise<void>>()
  const finishedErrors = new Map<string, unknown>()

  let monitorSources: FrameSources | null = null
  let monitorTimeline: Timeline | null = null
  let lastRenderTime = Number.NEGATIVE_INFINITY
  let finishedGeneration = 0
  let cardGeneration = 0
  let rendering = false
  let pendingRender: { time: number; version: number } | null = null
  let latestRenderVersion = 0

  const wallSize = computed(() => exportSize(timeline.value))
  const frameLayout = computed(() => progressFrame(wallSize.value, progressBarPlacement.value))
  const frameSize = computed(() => ({
    width: frameLayout.value.width,
    height: frameLayout.value.height,
  }))
  const previewScale = computed(() =>
    effectivePreviewScale(frameSize.value.width, frameSize.value.height, previewQuality.value),
  )
  const previewSize = computed(() =>
    previewRenderSize(frameSize.value.width, frameSize.value.height, previewScale.value),
  )

  const previewLocation = computed(() => {
    const current = timeline.value
    if (current.sections.length === 0) return null
    return locate(current, playheadSeconds.value)
  })
  const previewOpening = computed(() => previewLocation.value?.opening ?? false)
  const previewSection = computed<TimelineSection | null>(
    () => previewLocation.value?.section ?? null,
  )
  const previewIntro = computed(() => previewLocation.value?.intro ?? false)
  const previewBatch = computed<TimelineBatch | null>(() => previewLocation.value?.batch ?? null)
  const previewOpeningWall = computed(() => (previewOpening.value ? timeline.value.opening : null))
  const previewTitle = computed(() => {
    if (previewOpeningWall.value !== null) return '旅行者名片'
    const section = previewSection.value
    if (section === null) return '角色批次'
    if (previewIntro.value) return `${section.element}元素转场`
    return previewBatch.value?.character ?? '角色批次'
  })
  const headStatus = computed(() => {
    if (previewOpeningWall.value !== null) return '开场 · 旅行者名片'
    const section = previewSection.value
    if (section === null) return '正在准备时间线'
    return `${section.element} · ${previewIntro.value ? '元素转场' : previewTitle.value}`
  })
  const headMeta = computed<string[]>(() => {
    const location = previewLocation.value
    if (location === null) return []
    const meta: string[] = []
    let partDuration = 0
    if (location.opening) {
      const opening = timeline.value.opening
      if (opening === null) return []
      meta.push(`${opening.cells.length} 位旅行者`)
      partDuration = opening.duration
    } else {
      const section = location.section
      if (section === null) return []
      const sections = timeline.value.sections
      meta.push(`元素 ${sections.indexOf(section) + 1}/${sections.length}`)
      if (location.intro) {
        meta.push(`共 ${section.batches.length} 批`)
        partDuration = section.introDuration
      } else if (location.batch !== null) {
        meta.push(`批次 ${section.batches.indexOf(location.batch) + 1}/${section.batches.length}`)
        partDuration = location.batch.duration
      }
    }
    if (partDuration > 0) {
      meta.push(`本段 ${formatSeconds(location.localTime)} / ${formatSeconds(partDuration)}`)
    }
    return meta
  })

  function disposeMonitorSources(): void {
    monitorSources?.dispose()
    monitorSources = null
  }

  function closeCards(): void {
    cardGeneration += 1
    for (const bitmap of cards.values()) bitmap?.close()
    cards.clear()
    cardLoading.clear()
  }

  function clearFinishedFrames(): void {
    finishedGeneration += 1
    for (const frame of finishedFrames.values()) {
      if (frame.image instanceof ImageBitmap) frame.image.close()
    }
    finishedFrames.clear()
    finishedAttempted.clear()
    finishedLoading.clear()
    finishedErrors.clear()
  }

  function clearMonitorFrames(): void {
    latestRenderVersion += 1
    pendingRender = null
    disposeMonitorSources()
    closeCards()
    clearFinishedFrames()
    monitorTimeline = null
    lastRenderTime = Number.NEGATIVE_INFINITY
    monitorError.value = null
  }

  function requestCards(cells: readonly TimelineCell[]): void {
    const generation = cardGeneration
    const cardWidth = Math.round(CELL_WIDTH * previewScale.value)
    for (const cell of cells) {
      const url = cell.cardUrl
      if (url === null || cards.has(url) || cardLoading.has(url)) continue

      cardLoading.add(url)
      void loadCardImage(url, cardWidth).then((bitmap) => {
        if (generation !== cardGeneration) {
          bitmap?.close()
          return
        }
        cardLoading.delete(url)
        cards.set(url, bitmap)
        requestMonitorRender()
      })
    }
  }

  function requestCurrentCards(): void {
    const opening = previewOpeningWall.value
    if (opening !== null) {
      requestCards(opening.cells)
      return
    }
    const section = previewSection.value
    if (section !== null) requestCards(section.cells)
  }

  function requestMonitorRender(): void {
    const version = ++latestRenderVersion
    pendingRender = { time: playheadSeconds.value, version }
    void drainMonitor().catch((cause: unknown) => {
      monitorError.value = errorMessage(cause, '无法加载预览画面，请重试。')
    })
  }

  async function drainMonitor(): Promise<void> {
    if (rendering) return
    rendering = true
    monitorBusy.value = true
    try {
      while (pendingRender !== null) {
        const job = pendingRender
        pendingRender = null
        await renderMonitor(job.time, job.version)
      }
    } finally {
      rendering = false
      monitorBusy.value = false
    }
  }

  async function ensureFinishedBatches(
    section: TimelineSection | null,
    time: number,
  ): Promise<void> {
    const source = monitorSources
    if (source === null || section === null) return
    const generation = finishedGeneration
    const waits: Promise<void>[] = []

    for (const batch of section.batches) {
      const key = toMediaAssetKey(batch.clip.source, 'clip')
      const existingError = finishedErrors.get(key)
      if (existingError !== undefined) throw existingError
      if (finishedFrames.has(key) || finishedAttempted.has(key)) continue

      let pending = finishedLoading.get(key)
      if (pending === undefined) {
        if (batch.end > time + FINISHED_PRELOAD_SECONDS) continue
        pending = source
          .finish(batch)
          .then((frame) => {
            if (generation !== finishedGeneration) {
              if (frame?.image instanceof ImageBitmap) frame.image.close()
              return
            }
            finishedAttempted.add(key)
            if (frame !== null) finishedFrames.set(key, frame)
            requestMonitorRender()
          })
          .catch((cause: unknown) => {
            if (generation !== finishedGeneration) return
            finishedAttempted.add(key)
            finishedErrors.set(key, cause)
            requestMonitorRender()
          })
          .finally(() => {
            if (finishedLoading.get(key) === pending) finishedLoading.delete(key)
          })
        finishedLoading.set(key, pending)
      }

      if (batch.end <= time) waits.push(pending)
    }

    if (waits.length > 0) await Promise.all(waits)
    for (const batch of section.batches) {
      if (batch.end > time) continue
      const failure = finishedErrors.get(toMediaAssetKey(batch.clip.source, 'clip'))
      if (failure !== undefined) throw failure
    }
  }

  async function renderMonitor(time: number, version: number): Promise<void> {
    const currentCanvas = canvas.value
    const currentTimeline = timeline.value
    const contentSize = wallSize.value
    const outputSize = frameSize.value
    const preview = previewSize.value
    const scale = previewScale.value
    if (currentCanvas === null) return

    if (currentCanvas.width !== preview.width || currentCanvas.height !== preview.height) {
      currentCanvas.width = preview.width
      currentCanvas.height = preview.height
    }

    if (monitorTimeline !== currentTimeline) {
      disposeMonitorSources()
      clearFinishedFrames()
      monitorTimeline = currentTimeline
      lastRenderTime = Number.NEGATIVE_INFINITY
      monitorError.value = null
    }

    const context = currentCanvas.getContext('2d')
    if (context === null) return
    context.setTransform(scale, 0, 0, scale, 0, 0)

    try {
      if (progressBarPlacement.value !== 'off') await loadProgressBarFont()
      const location = locate(currentTimeline, time)
      if (monitorSources === null || time + 1e-6 < lastRenderTime) {
        disposeMonitorSources()
        monitorSources = createFrameSources(currentTimeline, Math.round(CELL_WIDTH * scale))
      }
      lastRenderTime = time

      await ensureFinishedBatches(location.section, time)
      const introFrame = toDrawableFrame(await monitorSources.intro(location))
      const batchFrame = toDrawableFrame(await monitorSources.batch(location))
      if (version !== latestRenderVersion) return

      monitorError.value = null
      renderFrame(context, {
        timeline: currentTimeline,
        time,
        size: outputSize,
        contentSize,
        progressBarPlacement: progressBarPlacement.value,
        cards,
        introFrame,
        batchFrame,
        batchAssetKey:
          location.batch === null ? null : toMediaAssetKey(location.batch.clip.source, 'clip'),
        finishedFrames,
      })
    } catch (cause) {
      if (version !== latestRenderVersion) return
      disposeMonitorSources()
      lastRenderTime = Number.NEGATIVE_INFINITY
      monitorError.value = errorMessage(cause, '无法加载预览画面，请重试。')
    }
  }

  function refresh(): void {
    requestCurrentCards()
    requestMonitorRender()
  }

  watch([previewSection, previewOpening], () => {
    clearFinishedFrames()
    requestCurrentCards()
    requestMonitorRender()
  })

  watch(playheadSeconds, requestMonitorRender)
  watch(wallSize, requestMonitorRender)

  watch([previewQuality, progressBarPlacement], () => {
    closeCards()
    clearFinishedFrames()
    disposeMonitorSources()
    lastRenderTime = Number.NEGATIVE_INFINITY
    requestCurrentCards()
    requestMonitorRender()
  })

  watch(timelineRevision, refresh)

  onMounted(async () => {
    await nextTick()
    refresh()
  })

  onBeforeUnmount(clearMonitorFrames)

  return {
    wallSize,
    frameSize,
    previewSection,
    headStatus,
    headMeta,
    monitorBusy,
    monitorError,
    refresh,
    clearMonitorFrames,
  }
}
