import { EncodedPacket, type EncodedAudioPacketSource } from 'mediabunny'
import { OUTPUT_CHANNELS, OUTPUT_SAMPLE_RATE } from '@renderer/core/audio/mix'
import { createWakeSignal, toExportError, waitForQueueRoom } from './encode-wake'

const AUDIO_CODEC = 'mp4a.40.2'
const AUDIO_BITRATE = 192000
/** AAC 按 1024 采样成帧，不足一帧的余量由编码器缓存。 */
export const AUDIO_CHUNK_FRAMES = 1024
const MAX_AUDIO_ENCODE_QUEUE = 16

export function audioEncoderConfig(): AudioEncoderConfig {
  return {
    codec: AUDIO_CODEC,
    sampleRate: OUTPUT_SAMPLE_RATE,
    numberOfChannels: OUTPUT_CHANNELS,
    bitrate: AUDIO_BITRATE,
  }
}

async function assertAudioConfigSupported(): Promise<void> {
  const support = await AudioEncoder.isConfigSupported(audioEncoderConfig())
  if (!support.supported) {
    throw new Error('这台电脑不支持所选导出规格，无法继续导出。')
  }
}

export function audioPacketCountEstimate(durationSeconds: number): number {
  const chunks = Math.ceil((durationSeconds * OUTPUT_SAMPLE_RATE) / AUDIO_CHUNK_FRAMES)
  return chunks + 32
}

export interface AudioEncoderSession {
  encode(buffer: AudioBuffer, onProgress?: (done: number, total: number) => void): Promise<void>
  abort(): void
}

export async function createAudioEncoder(
  source: EncodedAudioPacketSource,
): Promise<AudioEncoderSession> {
  await assertAudioConfigSupported()

  const wake = createWakeSignal()
  let failure: Error | null = null
  let pending: Promise<void> = Promise.resolve()
  let closed = false

  const recordFailure = (cause: unknown): Error => {
    failure ??= toExportError(cause)
    wake.notify()
    return failure
  }

  const onDequeue = (): void => wake.notify()

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      try {
        const packet = EncodedPacket.fromEncodedChunk(chunk)
        pending = pending
          .then(async () => {
            if (failure !== null) return
            await source.add(packet, meta)
          })
          .catch((cause: unknown) => {
            recordFailure(cause)
          })
      } catch (cause) {
        recordFailure(cause)
      }
    },
    error: (cause) => {
      recordFailure(cause)
    },
  })
  encoder.addEventListener('dequeue', onDequeue)

  const closeResources = (): void => {
    if (closed) return
    closed = true
    encoder.removeEventListener('dequeue', onDequeue)
    try {
      source.close()
    } catch (cause) {
      recordFailure(cause)
    }
    try {
      encoder.close()
    } catch (cause) {
      recordFailure(cause)
    }
  }

  try {
    encoder.configure(audioEncoderConfig())
  } catch (cause) {
    const error = recordFailure(cause)
    closeResources()
    throw error
  }

  const throwIfFailed = (): void => {
    if (failure !== null) throw failure
  }

  return {
    async encode(buffer, onProgress) {
      try {
        const channels: Float32Array[] = []
        for (let index = 0; index < OUTPUT_CHANNELS; index += 1) {
          channels.push(
            index < buffer.numberOfChannels
              ? buffer.getChannelData(index)
              : new Float32Array(buffer.length),
          )
        }

        const total = Math.ceil(buffer.length / AUDIO_CHUNK_FRAMES)
        for (let chunk = 0; chunk < total; chunk += 1) {
          throwIfFailed()
          const start = chunk * AUDIO_CHUNK_FRAMES
          const frames = Math.min(AUDIO_CHUNK_FRAMES, buffer.length - start)
          const planar = new Float32Array(frames * OUTPUT_CHANNELS)
          for (let channel = 0; channel < OUTPUT_CHANNELS; channel += 1) {
            planar.set(channels[channel].subarray(start, start + frames), channel * frames)
          }

          const data = new AudioData({
            format: 'f32-planar',
            sampleRate: OUTPUT_SAMPLE_RATE,
            numberOfFrames: frames,
            numberOfChannels: OUTPUT_CHANNELS,
            timestamp: Math.round((start / OUTPUT_SAMPLE_RATE) * 1_000_000),
            data: planar,
          })
          try {
            encoder.encode(data)
          } finally {
            data.close()
          }

          await waitForQueueRoom(encoder, MAX_AUDIO_ENCODE_QUEUE, wake, throwIfFailed)
          onProgress?.(chunk + 1, total)
        }

        await encoder.flush()
        await pending
      } catch (cause) {
        recordFailure(cause)
      } finally {
        closeResources()
      }
      throwIfFailed()
    },

    abort() {
      recordFailure(new Error('导出已取消'))
      closeResources()
    },
  }
}
