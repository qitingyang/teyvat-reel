import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { NormalizeResult } from '@renderer/core/audio/mix'

const PLAYBACK_UI_INTERVAL_MS = 1000 / 30

export type PlaybackState = 'ready' | 'busy' | 'error' | 'idle'

interface PlaybackClockOptions {
  audio: Readonly<Ref<NormalizeResult | null>>
  audioBusy: Readonly<Ref<boolean>>
  audioError: Readonly<Ref<string | null>>
  durationSeconds: Readonly<Ref<number>>
  playheadSeconds: Ref<number>
  followPlayhead: () => void
}

export function usePlaybackClock(options: PlaybackClockOptions) {
  const { audio, audioBusy, audioError, durationSeconds, playheadSeconds, followPlayhead } = options
  const playing = ref(false)
  const playbackState = computed<PlaybackState>(() => {
    if (audio.value !== null && !audioBusy.value && audioError.value === null) return 'ready'
    if (audioBusy.value) return 'busy'
    if (audioError.value !== null) return 'error'
    return 'idle'
  })

  let playbackFrame: number | null = null
  let audioContext: AudioContext | null = null
  let audioSource: AudioBufferSourceNode | null = null
  let clockOriginSeconds = 0
  let clockStartSeconds = 0
  let lastPlayheadUpdateMs = 0

  function stopAudioSource(): void {
    const source = audioSource
    audioSource = null
    if (source === null) return
    try {
      source.stop()
    } catch {
      // 音频源可能已经播放结束，再次调用 stop() 会抛错。
    }
    source.disconnect()
  }

  function startAudioClock(offset: number, buffer: AudioBuffer): void {
    audioContext ??= new AudioContext()
    const context = audioContext
    const source = context.createBufferSource()
    audioSource = source
    source.buffer = buffer
    source.connect(context.destination)
    const startAt = Math.min(Math.max(0, offset), Math.max(0, buffer.duration - 0.001))
    source.start(0, startAt)
    clockOriginSeconds = context.currentTime
    clockStartSeconds = startAt
    void context.resume().catch(() => {
      if (!playing.value || audioSource !== source) return
      stopPlayback()
    })
  }

  function tickPlayback(): void {
    if (!playing.value) return
    if (audioContext === null) {
      stopPlayback()
      return
    }
    const next = clockStartSeconds + Math.max(0, audioContext.currentTime - clockOriginSeconds)
    if (next >= durationSeconds.value) {
      playheadSeconds.value = durationSeconds.value
      stopPlayback()
      return
    }

    const stamp = performance.now()
    if (stamp - lastPlayheadUpdateMs >= PLAYBACK_UI_INTERVAL_MS) {
      playheadSeconds.value = next
      followPlayhead()
      lastPlayheadUpdateMs = stamp
    }
    playbackFrame = requestAnimationFrame(tickPlayback)
  }

  function stopPlayback(): void {
    if (playbackFrame !== null) {
      cancelAnimationFrame(playbackFrame)
      playbackFrame = null
    }
    stopAudioSource()
    playing.value = false
  }

  function togglePlayback(): void {
    if (playing.value) {
      stopPlayback()
      return
    }
    const currentAudio = audio.value
    if (currentAudio === null || playbackState.value !== 'ready' || durationSeconds.value === 0) {
      return
    }
    if (playheadSeconds.value >= durationSeconds.value) {
      playheadSeconds.value = 0
      followPlayhead()
    }

    try {
      startAudioClock(playheadSeconds.value, currentAudio.buffer)
    } catch {
      stopPlayback()
      return
    }
    playing.value = true
    lastPlayheadUpdateMs = 0
    playbackFrame = requestAnimationFrame(tickPlayback)
  }

  function stepPlayhead(delta: number): void {
    stopPlayback()
    playheadSeconds.value = Math.max(
      0,
      Math.min(durationSeconds.value, playheadSeconds.value + delta),
    )
    followPlayhead()
  }

  function resetPlayhead(): void {
    stopPlayback()
    playheadSeconds.value = 0
    followPlayhead()
  }

  watch(playbackState, (state) => {
    if (state !== 'ready' && playing.value) stopPlayback()
  })

  onBeforeUnmount(() => {
    stopPlayback()
    void audioContext?.close().catch(() => undefined)
    audioContext = null
  })

  return {
    playing,
    playbackState,
    togglePlayback,
    stopPlayback,
    stepPlayhead,
    resetPlayhead,
  }
}

export type PlaybackClock = ReturnType<typeof usePlaybackClock>
