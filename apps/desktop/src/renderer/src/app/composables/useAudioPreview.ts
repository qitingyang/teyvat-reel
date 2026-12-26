import { ref } from 'vue'
import type { Timeline } from '@shared/domain/composition'
import type { LibrarySnapshot } from '@shared/domain/library'
import { createDecodedAudioCache } from '@renderer/core/audio/cache'
import { generateNormalizedAudio, type NormalizeResult } from '@renderer/core/audio/mix'
import {
  audioPlanSignature,
  buildAudioTracks,
  type BgmSelection,
  type TimelineAudioTrack,
} from '@renderer/core/audio/tracks'
import { errorMessage } from '../errors'

export function useAudioPreview(
  getTimeline: () => Timeline | null,
  getBgm: () => BgmSelection | null,
  getLibrary: () => LibrarySnapshot | null = () => null,
) {
  const normalizedAudio = ref<NormalizeResult | null>(null)
  const audioBusy = ref(false)
  const audioError = ref<string | null>(null)
  const audioProgress = ref({ done: 0, total: 0 })

  const cache = createDecodedAudioCache()
  let cacheLibrary: LibrarySnapshot | null = null
  let generationToken = 0
  let worker: Promise<void> | null = null
  let pending = false
  let desiredPlan: string | null = null
  let desiredTracks: TimelineAudioTrack[] | null = null
  let activeController: AbortController | null = null
  let readyPlan: string | null = null

  function clearResult(): void {
    normalizedAudio.value = null
    readyPlan = null
  }

  function syncCacheScope(): boolean {
    const library = getLibrary()
    if (library === cacheLibrary) return false
    cacheLibrary = library
    cache.clear()
    return true
  }

  function resetAudioPreview(): void {
    generationToken += 1
    pending = false
    desiredPlan = null
    desiredTracks = null
    activeController?.abort()
    audioError.value = null
    audioProgress.value = { done: 0, total: 0 }
    clearResult()
    if (worker === null) audioBusy.value = false
  }

  function prepareAudio(): void {
    const current = getTimeline()
    if (current === null) return

    if (syncCacheScope()) resetAudioPreview()

    const tracks = buildAudioTracks(current, getBgm())
    const plan = audioPlanSignature(current, tracks)
    if (readyPlan === plan && normalizedAudio.value !== null) return
    if (desiredPlan === plan && (pending || worker !== null)) return

    if (readyPlan !== plan) clearResult()
    generationToken += 1
    desiredPlan = plan
    desiredTracks = tracks
    pending = true
    audioError.value = null
    audioProgress.value = { done: 0, total: 0 }
    activeController?.abort()

    if (worker === null) {
      audioBusy.value = true
      worker = runAudioQueue()
    }
  }

  async function runAudioQueue(): Promise<void> {
    try {
      while (pending) {
        pending = false
        const current = getTimeline()
        const plan = desiredPlan
        const tracks = desiredTracks
        if (current === null || plan === null || tracks === null) continue
        const token = generationToken
        const controller = new AbortController()
        activeController = controller

        try {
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
            getBgm(),
            tracks,
            { cache, signal: controller.signal },
          )
          if (token !== generationToken || controller.signal.aborted || getTimeline() !== current) {
            continue
          }
          normalizedAudio.value = result
          readyPlan = plan
          audioError.value = null
        } catch (cause) {
          if (token !== generationToken || controller.signal.aborted || getTimeline() !== current) {
            continue
          }
          normalizedAudio.value = null
          readyPlan = null
          audioError.value = errorMessage(cause)
        } finally {
          if (activeController === controller) activeController = null
        }
      }
    } finally {
      worker = null
      activeController = null
      if (pending && getTimeline() !== null) {
        audioBusy.value = true
        worker = runAudioQueue()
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
    resetAudioPreview,
  }
}
