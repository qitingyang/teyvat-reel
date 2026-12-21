import type { DecodedAudio } from './mix'

const DEFAULT_CACHE_BYTES = 256 * 1024 * 1024

export interface DecodedAudioCache {
  get(key: string): DecodedAudio | undefined
  set(key: string, audio: DecodedAudio): void
  clear(): void
}

function audioBytes(audio: DecodedAudio): number {
  return audio.channels.reduce((total, channel) => total + channel.byteLength, 0)
}

export function createDecodedAudioCache(maxBytes = DEFAULT_CACHE_BYTES): DecodedAudioCache {
  const entries = new Map<string, { audio: DecodedAudio; bytes: number }>()
  let totalBytes = 0

  return {
    get(key) {
      const entry = entries.get(key)
      if (entry === undefined) return undefined
      entries.delete(key)
      entries.set(key, entry)
      return entry.audio
    },
    set(key, audio) {
      const bytes = audioBytes(audio)
      if (bytes > maxBytes) return

      const previous = entries.get(key)
      if (previous !== undefined) {
        entries.delete(key)
        totalBytes -= previous.bytes
      }

      entries.set(key, { audio, bytes })
      totalBytes += bytes

      for (const [candidateKey, candidate] of entries) {
        if (totalBytes <= maxBytes) break
        if (candidateKey === key) continue
        entries.delete(candidateKey)
        totalBytes -= candidate.bytes
      }
    },
    clear() {
      entries.clear()
      totalBytes = 0
    },
  }
}
