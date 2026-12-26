import type { Timeline } from '@shared/domain/composition'
import type { DecodedAudioCache } from './cache'
import { measureChannelsLoudness, type LoudnessResult } from './loudness'
import { computePeaks, computeRms, PEAK_BUCKET_SECONDS, type PeakEnvelope } from './peaks'
import {
  buildAudioTracks,
  type AudioClipPlacement,
  type BgmSelection,
  type TimelineAudioTrack,
} from './tracks'

export const OUTPUT_SAMPLE_RATE = 48000
export const OUTPUT_CHANNELS = 2
const MAX_TRUE_PEAK_DBTP = -1
const TARGET_LUFS = -14

export interface DecodedAudio {
  sampleRate: number
  channels: Float32Array[]
}

interface AudioAnalysis {
  truePeakDbtp?: number
  peakEnvelope?: PeakEnvelope
  rmsEnvelope?: PeakEnvelope
}

const audioAnalysis = new WeakMap<DecodedAudio, AudioAnalysis>()

interface PlaceOptions {
  load: (clip: AudioClipPlacement) => Promise<DecodedAudio | null>
  onProgress?: (done: number, total: number) => void
  /** 逐片段压低峰值，避免叠加后超限而必须使用限幅器。 */
  truePeakCeilingDbtp: number
  signal?: AbortSignal
}

interface PlacedTimeline {
  sampleRate: number
  channels: Float32Array[]
  durationSeconds: number
  envelopes: Map<string, PeakEnvelope>
}

interface MixedAudio {
  buffer: AudioBuffer
  envelopes: Map<string, PeakEnvelope>
}

function mixClip(
  target: Float32Array[],
  source: DecodedAudio,
  offset: number,
  maxFrames: number,
  fadeStartFrame: number,
  totalFrames: number,
): void {
  for (let channel = 0; channel < target.length; channel += 1) {
    const sourceChannel = source.channels[Math.min(channel, source.channels.length - 1)]
    if (sourceChannel === undefined) continue
    const end = Math.min(target[channel].length, offset + sourceChannel.length, offset + maxFrames)
    for (let index = offset; index < end; index += 1) {
      let value = sourceChannel[index - offset]
      if (index >= fadeStartFrame && totalFrames > fadeStartFrame) {
        value *= Math.max(0, 1 - (index - fadeStartFrame) / (totalFrames - fadeStartFrame))
      }
      target[channel][index] += value
    }
  }
}

function analysisFor(source: DecodedAudio): AudioAnalysis {
  let analysis = audioAnalysis.get(source)
  if (analysis === undefined) {
    analysis = {}
    audioAnalysis.set(source, analysis)
  }
  return analysis
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('音频准备已取消', 'AbortError')
}

function clipGain(
  source: DecodedAudio,
  ceilingDbtp: number,
  analysis = analysisFor(source),
): number {
  const truePeakDbtp =
    analysis.truePeakDbtp ??
    measureChannelsLoudness(source.channels, source.sampleRate).truePeakDbtp
  analysis.truePeakDbtp = truePeakDbtp
  if (!Number.isFinite(truePeakDbtp)) return 1
  return Math.min(1, 10 ** ((ceilingDbtp - truePeakDbtp) / 20))
}

function trackGain(track: TimelineAudioTrack): number {
  return Number.isFinite(track.gainDb) ? 10 ** (track.gainDb / 20) : 1
}

function scaleDecoded(source: DecodedAudio, gain: number): DecodedAudio {
  return {
    sampleRate: source.sampleRate,
    channels: source.channels.map(
      (channel) => channel.map((value) => value * gain) as Float32Array,
    ),
  }
}

export async function placeTracksOnTimeline(
  tracks: TimelineAudioTrack[],
  durationSeconds: number,
  sampleRate: number,
  channels: number,
  options: PlaceOptions,
): Promise<PlacedTimeline> {
  const totalFrames = Math.round(durationSeconds * sampleRate)
  const target = Array.from({ length: channels }, () => new Float32Array(totalFrames))
  const totalClips = tracks.reduce((sum, track) => sum + track.clips.length, 0)
  const envelopes = new Map<string, PeakEnvelope>()
  throwIfAborted(options.signal)

  let done = 0
  for (const track of tracks) {
    const laneGain = trackGain(track)
    const fadeOutFrames = Math.round((track.fadeOutSeconds ?? 0) * sampleRate)
    const fadeStartFrame = Math.max(0, totalFrames - fadeOutFrames)
    for (const clip of track.clips) {
      throwIfAborted(options.signal)
      const offset = Math.max(0, Math.round(clip.start * sampleRate))
      const maxFrames = Math.max(0, Math.round(clip.duration * sampleRate))
      if (offset < totalFrames && maxFrames > 0) {
        const decoded = await options.load(clip)
        throwIfAborted(options.signal)
        if (decoded === null && clip.customCharacter !== null) {
          throw new Error(
            `自定义角色「${clip.customCharacter}」的语音无法加载，请在自定义角色管理中替换素材后重试。`,
          )
        }
        if (decoded !== null) {
          const sourceKey = clip.assetKey
          const analysis = analysisFor(decoded)
          if (!envelopes.has(sourceKey)) {
            const samplesPerBucket = Math.round(decoded.sampleRate * PEAK_BUCKET_SECONDS)
            let envelope = clip.source === 'bgm' ? analysis.rmsEnvelope : analysis.peakEnvelope
            if (envelope === undefined) {
              envelope =
                clip.source === 'bgm'
                  ? computeRms(decoded.channels, samplesPerBucket)
                  : computePeaks(decoded.channels, samplesPerBucket)
              if (clip.source === 'bgm') analysis.rmsEnvelope = envelope
              else analysis.peakEnvelope = envelope
            }
            envelopes.set(sourceKey, envelope)
          }
          const gain = laneGain * clipGain(decoded, options.truePeakCeilingDbtp, analysis)
          const source = gain === 1 ? decoded : scaleDecoded(decoded, gain)
          const sourceFrames = source.channels[0]?.length ?? 0

          if (track.loop === true && sourceFrames > 0) {
            const sourceDuration = sourceFrames / source.sampleRate
            const clipEnd = clip.start + clip.duration
            for (let cursor = clip.start; cursor < clipEnd; cursor += sourceDuration) {
              throwIfAborted(options.signal)
              const frames = Math.min(
                sourceFrames,
                Math.round(Math.min(clipEnd - cursor, clip.duration) * sampleRate),
              )
              if (frames <= 0) break
              mixClip(
                target,
                source,
                Math.round(cursor * sampleRate),
                frames,
                fadeStartFrame,
                totalFrames,
              )
            }
          } else {
            mixClip(target, source, offset, maxFrames, fadeStartFrame, totalFrames)
          }
        }
      }
      done += 1
      options.onProgress?.(done, totalClips)
    }
  }

  return {
    sampleRate,
    channels: target,
    durationSeconds: totalFrames / sampleRate,
    envelopes,
  }
}

function toDecodedAudio(buffer: AudioBuffer): DecodedAudio {
  const channels: Float32Array[] = []
  for (let index = 0; index < buffer.numberOfChannels; index += 1) {
    channels.push(buffer.getChannelData(index))
  }
  return { sampleRate: buffer.sampleRate, channels }
}

async function resampleToOutput(buffer: AudioBuffer): Promise<AudioBuffer> {
  if (buffer.sampleRate === OUTPUT_SAMPLE_RATE) return buffer
  const frames = Math.ceil(buffer.duration * OUTPUT_SAMPLE_RATE)
  const offline = new OfflineAudioContext(OUTPUT_CHANNELS, frames, OUTPUT_SAMPLE_RATE)
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start()
  return offline.startRendering()
}

async function buildMixedAudio(
  timeline: Timeline,
  onProgress?: (done: number, total: number) => void,
  bgm: BgmSelection | null = null,
  tracks: TimelineAudioTrack[] = buildAudioTracks(timeline, bgm),
  options: { cache?: DecodedAudioCache; signal?: AbortSignal } = {},
): Promise<MixedAudio> {
  throwIfAborted(options.signal)
  const context = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE })
  try {
    const placed = await placeTracksOnTimeline(
      tracks,
      timeline.totalDuration,
      OUTPUT_SAMPLE_RATE,
      OUTPUT_CHANNELS,
      {
        onProgress,
        truePeakCeilingDbtp: MAX_TRUE_PEAK_DBTP,
        signal: options.signal,
        load: async (clip) => {
          const cacheKey = clip.assetKey
          const cached = options.cache?.get(cacheKey)
          if (cached !== undefined) return cached
          try {
            throwIfAborted(options.signal)
            const response = await fetch(clip.url, { signal: options.signal })
            if (!response.ok) throw new Error('无法打开音频文件，请检查文件是否完整后重试。')
            const decodedBuffer = await context.decodeAudioData(await response.arrayBuffer())
            throwIfAborted(options.signal)
            if (clip.customCharacter !== null && decodedBuffer.length === 0) {
              throw new Error('这段语音没有声音，请更换素材后重试。')
            }
            const decoded = toDecodedAudio(await resampleToOutput(decodedBuffer))
            throwIfAborted(options.signal)
            options.cache?.set(cacheKey, decoded)
            return decoded
          } catch (cause) {
            if (options.signal?.aborted === true) throw cause
            if (clip.customCharacter === null) {
              const label = clip.source === 'bgm' ? '背景音乐' : '角色语音'
              throw new Error(`${label}无法播放，请检查素材包中的文件是否完整后重试。`, {
                cause,
              })
            }
            throw new Error(
              `自定义角色「${clip.customCharacter}」的语音无法播放，请在自定义角色管理中替换素材后重试。`,
              { cause },
            )
          }
        },
      },
    )
    throwIfAborted(options.signal)

    const output = context.createBuffer(
      OUTPUT_CHANNELS,
      placed.channels[0].length,
      OUTPUT_SAMPLE_RATE,
    )
    placed.channels.forEach((channel, index) => {
      output.copyToChannel(channel as Float32Array<ArrayBuffer>, index)
    })
    return { buffer: output, envelopes: placed.envelopes }
  } finally {
    void context.close().catch(() => undefined)
  }
}

export function measureBufferLoudness(buffer: AudioBuffer): LoudnessResult {
  const channels: Float32Array[] = []
  for (let index = 0; index < buffer.numberOfChannels; index += 1) {
    channels.push(buffer.getChannelData(index))
  }
  return measureChannelsLoudness(channels, buffer.sampleRate)
}

export interface NormalizeResult {
  buffer: AudioBuffer
  envelopes: Map<string, PeakEnvelope>
  before: LoudnessResult
  after: LoudnessResult
  gainedDb: number
}

export function normalizeToTarget(
  buffer: AudioBuffer,
  targetLufs: number,
  maxTruePeakDbtp: number,
  envelopes: Map<string, PeakEnvelope> = new Map(),
  signal?: AbortSignal,
): NormalizeResult {
  throwIfAborted(signal)
  const before = measureBufferLoudness(buffer)
  const loudnessGain = Number.isFinite(before.integratedLufs)
    ? targetLufs - before.integratedLufs
    : 0
  const peakCeiling = Number.isFinite(before.truePeakDbtp)
    ? maxTruePeakDbtp - before.truePeakDbtp
    : Number.POSITIVE_INFINITY
  const gainDb = Math.min(loudnessGain, peakCeiling)
  const factor = 10 ** (gainDb / 20)

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    throwIfAborted(signal)
    const data = buffer.getChannelData(channel)
    for (let index = 0; index < data.length; index += 1) data[index] *= factor
  }

  return {
    buffer,
    envelopes,
    before,
    after: measureBufferLoudness(buffer),
    gainedDb: gainDb,
  }
}

export async function generateNormalizedAudio(
  timeline: Timeline,
  onProgress?: (done: number, total: number) => void,
  bgm: BgmSelection | null = null,
  tracks: TimelineAudioTrack[] = buildAudioTracks(timeline, bgm),
  options: { cache?: DecodedAudioCache; signal?: AbortSignal } = {},
): Promise<NormalizeResult> {
  const mixed = await buildMixedAudio(timeline, onProgress, bgm, tracks, options)
  return normalizeToTarget(
    mixed.buffer,
    TARGET_LUFS,
    MAX_TRUE_PEAK_DBTP,
    mixed.envelopes,
    options.signal,
  )
}
