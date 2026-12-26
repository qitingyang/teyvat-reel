import { EncodedPacket, type EncodedVideoPacketSource } from 'mediabunny'
import { createWakeSignal, toExportError, waitForQueueRoom } from './encode-wake'

export { fitH264MaxLevel, h264CodecString, h264Level } from '@shared/domain/export-rules'

export interface VideoExportOptions {
  width: number
  height: number
  fps: number
  bitrate: number
  codec: string
}

export const MAX_ENCODE_QUEUE = 8

export function videoEncoderConfig(options: VideoExportOptions): VideoEncoderConfig {
  return {
    codec: options.codec,
    width: options.width,
    height: options.height,
    framerate: options.fps,
    bitrate: options.bitrate,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  }
}

export async function isVideoEncoderConfigSupported(options: VideoExportOptions): Promise<boolean> {
  try {
    const support = await VideoEncoder.isConfigSupported(videoEncoderConfig(options))
    return support.supported === true
  } catch {
    return false
  }
}

async function assertVideoConfigSupported(options: VideoExportOptions): Promise<void> {
  if (!(await isVideoEncoderConfigSupported(options))) {
    throw new Error('这台电脑不支持所选导出规格，无法导出。请降低分辨率或帧率后重试。')
  }
}

export function videoPacketCountEstimate(durationSeconds: number, fps: number): number {
  return Math.ceil(durationSeconds * fps) + Math.ceil(fps) + 8
}

export interface VideoEncoderSession {
  encode(frame: VideoFrame): Promise<void>
  finish(): Promise<void>
  abort(): void
}

export async function createVideoEncoder(
  options: VideoExportOptions,
  source: EncodedVideoPacketSource,
): Promise<VideoEncoderSession> {
  await assertVideoConfigSupported(options)

  const wake = createWakeSignal()
  let failure: Error | null = null
  let pending: Promise<void> = Promise.resolve()
  let encoded = 0
  let closed = false

  const recordFailure = (cause: unknown): Error => {
    failure ??= toExportError(cause)
    wake.notify()
    return failure
  }

  const onDequeue = (): void => wake.notify()

  const encoder = new VideoEncoder({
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
        encoded += 1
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
    encoder.configure(videoEncoderConfig(options))
  } catch (cause) {
    const error = recordFailure(cause)
    closeResources()
    throw error
  }

  const throwIfFailed = (): void => {
    if (failure !== null) throw failure
  }

  return {
    async encode(frame) {
      let succeeded = false
      try {
        throwIfFailed()
        await waitForQueueRoom(encoder, MAX_ENCODE_QUEUE, wake, throwIfFailed)
        encoder.encode(frame, { keyFrame: encoded % (options.fps * 2) === 0 })
        await waitForQueueRoom(encoder, MAX_ENCODE_QUEUE, wake, throwIfFailed)
        throwIfFailed()
        succeeded = true
      } catch (cause) {
        recordFailure(cause)
      } finally {
        if (!succeeded) closeResources()
      }
      throwIfFailed()
    },

    async finish() {
      try {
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
