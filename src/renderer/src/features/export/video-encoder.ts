import { EncodedPacket, type EncodedVideoPacketSource } from 'mediabunny'
import { createWakeSignal, toExportError, waitForQueueRoom } from './encode-wake'

export interface VideoExportOptions {
  width: number
  height: number
  fps: number
  bitrate: number
  codec: string
}

const H264_HIGH_PROFILE_PREFIX = 'avc1.6400'
/** 每项对应 H.264 的 MaxFS（宏块/帧）与 MaxMBPS（宏块/秒）。 */
const H264_LEVELS = [
  { maxFrameMbs: 3600, ceiling: 108_000, idc: 0x1f, name: '3.1' },
  { maxFrameMbs: 8192, ceiling: 245_760, idc: 0x28, name: '4.0' },
  { maxFrameMbs: 8704, ceiling: 522_240, idc: 0x2a, name: '4.2' },
  { maxFrameMbs: 36_864, ceiling: 983_040, idc: 0x33, name: '5.1' },
  { maxFrameMbs: 36_864, ceiling: 2_073_600, idc: 0x34, name: '5.2' },
] as const

export const MAX_ENCODE_QUEUE = 8
const MAX_ENCODER_EDGE = 4096

interface H264Level {
  idc: number
  name: string
}

const H264_MAX_LEVEL = H264_LEVELS[H264_LEVELS.length - 1]

function frameMacroblocks(width: number, height: number): number {
  return Math.ceil(width / 16) * Math.ceil(height / 16)
}

export function h264Level(width: number, height: number, fps: number): H264Level {
  const frameMbs = frameMacroblocks(width, height)
  const macroblocksPerSecond = frameMbs * fps
  const level = H264_LEVELS.find(
    (candidate) => frameMbs <= candidate.maxFrameMbs && macroblocksPerSecond <= candidate.ceiling,
  )
  if (level === undefined) {
    throw new Error('当前分辨率或帧率过高，无法导出。请降低分辨率或帧率后重试。')
  }
  return level
}

const evenDown = (value: number): number => Math.max(2, Math.floor(value / 2) * 2)

export function fitH264MaxLevel(
  width: number,
  height: number,
  fps: number,
): { width: number; height: number } {
  const fits = (candidateWidth: number, candidateHeight: number): boolean => {
    const frameMbs = frameMacroblocks(candidateWidth, candidateHeight)
    return (
      frameMbs <= H264_MAX_LEVEL.maxFrameMbs &&
      frameMbs * fps <= H264_MAX_LEVEL.ceiling &&
      candidateWidth <= MAX_ENCODER_EDGE &&
      candidateHeight <= MAX_ENCODER_EDGE
    )
  }

  const wholeWidth = Math.max(2, Math.floor(width))
  const wholeHeight = Math.max(2, Math.floor(height))
  if (fits(wholeWidth, wholeHeight)) return { width: wholeWidth, height: wholeHeight }

  // 宏块按边向上取整，缩放后仍可能多出一行或一列。
  const allowed = Math.min(H264_MAX_LEVEL.maxFrameMbs, Math.floor(H264_MAX_LEVEL.ceiling / fps))
  const scaled = (ratio: number) => ({
    width: evenDown(wholeWidth * ratio),
    height: evenDown(wholeHeight * ratio),
  })
  let factor = Math.min(
    Math.sqrt(allowed / frameMacroblocks(wholeWidth, wholeHeight)),
    MAX_ENCODER_EDGE / wholeWidth,
    MAX_ENCODER_EDGE / wholeHeight,
  )
  const step = 2 / Math.max(wholeWidth, wholeHeight)
  let fitted = scaled(factor)
  while (!fits(fitted.width, fitted.height) && factor > 0) {
    factor -= step
    fitted = scaled(factor)
  }
  return fitted
}

export function h264CodecString(level: H264Level): string {
  return H264_HIGH_PROFILE_PREFIX + level.idc.toString(16).toUpperCase().padStart(2, '0')
}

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
