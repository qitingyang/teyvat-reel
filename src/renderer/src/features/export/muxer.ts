import {
  EncodedAudioPacketSource,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from 'mediabunny'
import { audioPacketCountEstimate } from './audio-encoder'
import { videoPacketCountEstimate } from './video-encoder'

export type MuxChunk = { data: Uint8Array; position: number }

interface MuxerOptions {
  durationSeconds: number
  fps: number
  bitrate: number
  write: (chunk: MuxChunk) => Promise<void>
}

export interface Muxer {
  video: EncodedVideoPacketSource
  audio: EncodedAudioPacketSource
  start(): Promise<void>
  finalize(): Promise<void>
  cancel(): Promise<void>
}

/** `reserve` 会在结尾改写文件头，所以必须按偏移写入，不能攒完整 MP4 再重写。 */
export function createMuxer(options: MuxerOptions): Muxer {
  const writable = new WritableStream<MuxChunk>({
    async write(chunk) {
      await options.write({ data: chunk.data, position: chunk.position })
    },
  })

  const target = new StreamTarget(writable)
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'reserve' }),
    target,
  })

  const video = new EncodedVideoPacketSource('avc')
  const audio = new EncodedAudioPacketSource('aac')

  output.addVideoTrack(video, {
    frameRate: options.fps,
    maximumPacketCount: videoPacketCountEstimate(options.durationSeconds, options.fps),
    bitrate: options.bitrate,
  })
  output.addAudioTrack(audio, {
    maximumPacketCount: audioPacketCountEstimate(options.durationSeconds),
  })

  return {
    video,
    audio,
    start: () => output.start(),
    finalize: () => output.finalize(),
    cancel: () => output.cancel(),
  }
}
