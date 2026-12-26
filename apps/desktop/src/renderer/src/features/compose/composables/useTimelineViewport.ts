import { computed, nextTick, onBeforeUnmount, ref, type Ref } from 'vue'
import { edgeAutoScrollStep } from '../model/auto-scroll'
import type { TrackItem } from '../model/track-items'
import type { PlaybackClock } from './usePlaybackClock'

const MIN_PIXELS_PER_SECOND = 4
const MAX_PIXELS_PER_SECOND = 120
const HEADER_WIDTH = 128
const AUTO_SCROLL_EDGE = 40
const AUTO_SCROLL_MAX_STEP = 18
const PLAYBACK_FOLLOW_MARGIN = 64

interface TimelineViewportOptions {
  trackViewportRef: Readonly<Ref<HTMLDivElement | null>>
  playheadSeconds: Ref<number>
  durationSeconds: Readonly<Ref<number>>
  trackItems: Readonly<Ref<TrackItem[]>>
  playback: PlaybackClock
}

export function useTimelineViewport(options: TimelineViewportOptions) {
  const { trackViewportRef, playheadSeconds, durationSeconds, trackItems, playback } = options
  const pixelsPerSecond = ref(48)
  const scrubbing = ref(false)

  let scrubClientX: number | null = null
  let autoScrollFrame: number | null = null

  const timelineWidth = computed(
    () => HEADER_WIDTH + Math.ceil(durationSeconds.value * pixelsPerSecond.value) + 1,
  )
  const rulerBodyWidth = computed(() => timelineWidth.value - HEADER_WIDTH)
  const rulerStepSeconds = computed(() => {
    if (pixelsPerSecond.value >= 80) return 1
    if (pixelsPerSecond.value >= 40) return 2
    if (pixelsPerSecond.value >= 24) return 5
    return 10
  })
  const rulerTicks = computed(() => {
    const ticks: { second: number; label: string }[] = []
    for (let second = 0; second <= durationSeconds.value; second += rulerStepSeconds.value) {
      ticks.push({ second, label: `${second}s` })
    }
    return ticks
  })
  const gridStep = computed(() => Math.max(24, rulerStepSeconds.value * pixelsPerSecond.value))
  const playheadLeft = computed(
    () => `${HEADER_WIDTH + Math.round(playheadSeconds.value * pixelsPerSecond.value)}px`,
  )

  function snapPoints(): number[] {
    const points = new Set<number>()
    for (const item of trackItems.value) {
      points.add(item.start)
      points.add(item.start + item.duration)
    }
    return [...points].sort((left, right) => left - right)
  }

  function positionFromClientX(clientX: number): number {
    const viewport = trackViewportRef.value
    if (viewport === null || durationSeconds.value === 0) return 0
    const bounds = viewport.getBoundingClientRect()
    const x = clientX - bounds.left + viewport.scrollLeft - HEADER_WIDTH
    return Math.max(0, Math.min(durationSeconds.value, x / pixelsPerSecond.value))
  }

  function seekAtClientX(clientX: number): void {
    const exact = positionFromClientX(clientX)
    const tolerance = 4 / pixelsPerSecond.value
    const snapped = snapPoints().find((point) => Math.abs(point - exact) <= tolerance)
    playheadSeconds.value = snapped ?? exact
  }

  function stopAutoScroll(): void {
    if (autoScrollFrame !== null) {
      cancelAnimationFrame(autoScrollFrame)
      autoScrollFrame = null
    }
    scrubClientX = null
  }

  function autoScrollTick(): void {
    autoScrollFrame = null
    const viewport = trackViewportRef.value
    if (!scrubbing.value || scrubClientX === null || viewport === null) return

    const bounds = viewport.getBoundingClientRect()
    const contentWidth = bounds.width - HEADER_WIDTH
    const step = edgeAutoScrollStep({
      clientX: scrubClientX,
      contentLeft: bounds.left + HEADER_WIDTH,
      viewportRight: bounds.right,
      edgeWidth: Math.min(AUTO_SCROLL_EDGE, Math.max(12, contentWidth / 4)),
      maxStep: AUTO_SCROLL_MAX_STEP,
    })

    if (step !== 0) {
      const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      const next = Math.min(maxScroll, Math.max(0, viewport.scrollLeft + step))
      if (next !== viewport.scrollLeft) {
        viewport.scrollLeft = next
        seekAtClientX(scrubClientX)
      }
    }

    autoScrollFrame = requestAnimationFrame(autoScrollTick)
  }

  function startAutoScroll(): void {
    if (autoScrollFrame === null) autoScrollFrame = requestAnimationFrame(autoScrollTick)
  }

  function followPlayhead(): void {
    const viewport = trackViewportRef.value
    if (viewport === null) return

    const x = HEADER_WIDTH + playheadSeconds.value * pixelsPerSecond.value
    const visibleLeft = viewport.scrollLeft + HEADER_WIDTH
    const visibleRight = viewport.scrollLeft + viewport.clientWidth - PLAYBACK_FOLLOW_MARGIN
    const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth)

    if (x > visibleRight) {
      viewport.scrollLeft = Math.min(maxScroll, x - viewport.clientWidth + PLAYBACK_FOLLOW_MARGIN)
    } else if (x < visibleLeft) {
      viewport.scrollLeft = Math.max(0, x - HEADER_WIDTH)
    }
  }

  function beginSeek(event: PointerEvent): void {
    playback.stopPlayback()
    scrubbing.value = true
    scrubClientX = event.clientX
    trackViewportRef.value?.setPointerCapture(event.pointerId)
    seekAtClientX(event.clientX)
    startAutoScroll()
  }

  function moveSeek(event: PointerEvent): void {
    if (!scrubbing.value) return
    scrubClientX = event.clientX
    seekAtClientX(event.clientX)
  }

  function endSeek(event: PointerEvent): void {
    if (!scrubbing.value) return
    seekAtClientX(event.clientX)
    scrubbing.value = false
    stopAutoScroll()
    if (trackViewportRef.value?.hasPointerCapture(event.pointerId) === true) {
      trackViewportRef.value.releasePointerCapture(event.pointerId)
    }
  }

  function cancelSeek(event: PointerEvent): void {
    scrubbing.value = false
    stopAutoScroll()
    if (trackViewportRef.value?.hasPointerCapture(event.pointerId) === true) {
      trackViewportRef.value.releasePointerCapture(event.pointerId)
    }
  }

  function zoom(change: number): void {
    pixelsPerSecond.value = Math.max(
      MIN_PIXELS_PER_SECOND,
      Math.min(MAX_PIXELS_PER_SECOND, pixelsPerSecond.value + change),
    )
  }

  function fitTimeline(): void {
    const width = trackViewportRef.value?.clientWidth ?? 0
    if (width <= HEADER_WIDTH || durationSeconds.value === 0) return
    pixelsPerSecond.value = Math.max(
      MIN_PIXELS_PER_SECOND,
      Math.min(MAX_PIXELS_PER_SECOND, (width - HEADER_WIDTH - 8) / durationSeconds.value),
    )
  }

  function onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.altKey && !event.metaKey) return
    const viewport = trackViewportRef.value
    if (viewport === null || durationSeconds.value === 0) return
    event.preventDefault()

    const bounds = viewport.getBoundingClientRect()
    const pointerX = Math.max(HEADER_WIDTH, Math.min(bounds.width, event.clientX - bounds.left))
    const anchorTime = Math.max(
      0,
      Math.min(
        durationSeconds.value,
        (pointerX + viewport.scrollLeft - HEADER_WIDTH) / pixelsPerSecond.value,
      ),
    )
    const pixels =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? bounds.height
          : 1
    const next = Math.max(
      MIN_PIXELS_PER_SECOND,
      Math.min(
        MAX_PIXELS_PER_SECOND,
        pixelsPerSecond.value * Math.exp(-event.deltaY * pixels * 0.0015),
      ),
    )
    if (next === pixelsPerSecond.value) return

    pixelsPerSecond.value = next
    void nextTick(() => {
      const maxScroll = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
      viewport.scrollLeft = Math.max(
        0,
        Math.min(maxScroll, HEADER_WIDTH + anchorTime * next - pointerX),
      )
    })
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      event.preventDefault()
      playback.togglePlayback()
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      playback.stepPlayhead(-1 / 30)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      playback.stepPlayhead(1 / 30)
    } else if (event.key === 'Home') {
      event.preventDefault()
      playback.resetPlayhead()
    } else if (event.key === 'End') {
      event.preventDefault()
      playback.stepPlayhead(durationSeconds.value)
    }
  }

  onBeforeUnmount(stopAutoScroll)

  return {
    pixelsPerSecond,
    scrubbing,
    timelineWidth,
    rulerBodyWidth,
    rulerTicks,
    gridStep,
    playheadLeft,
    followPlayhead,
    beginSeek,
    moveSeek,
    endSeek,
    cancelSeek,
    zoom,
    fitTimeline,
    onWheel,
    onKeydown,
  }
}
