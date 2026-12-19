import { ref } from 'vue'
import type { Timeline } from '@shared/domain/composition'
import { generateNormalizedAudio, type NormalizeResult } from '@renderer/core/audio/mix'
import { buildAudioTracks, type BgmSelection } from '@renderer/core/audio/tracks'
import { errorMessage } from '../errors'

export function useAudioPreview(
  getTimeline: () => Timeline | null,
  getBgm: () => BgmSelection | null,
) {
  const normalizedAudio = ref<NormalizeResult | null>(null)
  const audioBusy = ref(false)
  const audioError = ref<string | null>(null)
  const audioProgress = ref({ done: 0, total: 0 })

  let generationToken = 0
  let worker: Promise<void> | null = null
  let pending = false

  function resetAudioPreview(): void {
    generationToken += 1
    pending = false
    if (worker === null) audioBusy.value = false
    audioError.value = null
    audioProgress.value = { done: 0, total: 0 }
    normalizedAudio.value = null
  }

  function prepareAudio(): void {
    const current = getTimeline()
    if (current === null) return

    generationToken += 1
    pending = true
    audioError.value = null
    audioProgress.value = { done: 0, total: 0 }

    if (worker === null) {
      audioBusy.value = true
      worker = runAudioQueue()
    }
  }

  function refreshAudioPreview(): void {
    generationToken += 1
    audioError.value = null
    audioProgress.value = { done: 0, total: 0 }
    prepareAudio()
  }

  async function runAudioQueue(): Promise<void> {
    try {
      while (pending) {
        pending = false
        const current = getTimeline()
        if (current === null) break
        const token = generationToken

        try {
          const bgm = getBgm()
          const tracks = buildAudioTracks(current, bgm)
          audioProgress.value = {
            done: 0,
            total: tracks.reduce((sum, track) => sum + track.clips.length, 0),
          }
          const result = await generateNormalizedAudio(
            current,
            (done, total) => {
              if (token === generationToken && getTimeline() === current) {
                audioProgress.value = { done, total }
              }
            },
            bgm,
            tracks,
          )
          if (token !== generationToken || getTimeline() !== current) continue
          normalizedAudio.value = result
          audioError.value = null
        } catch (cause) {
          if (token !== generationToken || getTimeline() !== current) continue
          normalizedAudio.value = null
          audioError.value = errorMessage(cause)
        }
      }
    } finally {
      worker = null
      if (pending && getTimeline() !== null) {
        prepareAudio()
      } else {
        audioBusy.value = false
      }
    }
  }

  return {
    normalizedAudio,
    audioBusy,
    audioError,
    audioProgress,
    prepareAudio,
    refreshAudioPreview,
    resetAudioPreview,
  }
}
