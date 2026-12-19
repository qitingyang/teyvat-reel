export type PeakEnvelope = Float32Array

export const PEAK_BUCKET_SECONDS = 0.04

export function computePeaks(
  channels: readonly Float32Array[],
  samplesPerBucket: number,
): PeakEnvelope {
  const bucket = Math.max(1, Math.floor(samplesPerBucket))
  const frames = channels.reduce((longest, data) => Math.max(longest, data.length), 0)
  const peaks = new Float32Array(Math.ceil(frames / bucket))

  for (const data of channels) {
    for (let index = 0; index < data.length; index += 1) {
      const slot = Math.floor(index / bucket)
      const value = Math.abs(data[index])
      if (value > peaks[slot]) peaks[slot] = value
    }
  }

  let loudest = 0
  for (const peak of peaks) if (peak > loudest) loudest = peak
  if (loudest === 0) return peaks
  for (let index = 0; index < peaks.length; index += 1) peaks[index] /= loudest
  return peaks
}

/** BGM 母带的峰值电平接近恒定，改用 RMS 才能保留能量起伏。 */
export function computeRms(
  channels: readonly Float32Array[],
  samplesPerBucket: number,
): PeakEnvelope {
  const bucket = Math.max(1, Math.floor(samplesPerBucket))
  const frames = channels.reduce((longest, data) => Math.max(longest, data.length), 0)
  const values = new Float32Array(Math.ceil(frames / bucket))

  for (const data of channels) {
    for (let index = 0; index < data.length; index += 1) {
      const slot = Math.floor(index / bucket)
      const sample = data[index]
      values[slot] += sample * sample
    }
  }

  let loudest = 0
  for (let index = 0; index < values.length; index += 1) {
    const value = Math.sqrt(values[index] / bucket)
    values[index] = value
    if (value > loudest) loudest = value
  }
  if (loudest === 0) return values
  for (let index = 0; index < values.length; index += 1) values[index] /= loudest
  return values
}

export function envelopeToBars(envelope: PeakEnvelope, barCount: number): number[] {
  const bars = Math.max(1, Math.floor(barCount))
  if (envelope.length === 0) return []

  const heights: number[] = []
  for (let bar = 0; bar < bars; bar += 1) {
    const from = Math.floor((envelope.length * bar) / bars)
    const to = Math.max(from + 1, Math.floor((envelope.length * (bar + 1)) / bars))
    let peak = 0
    for (let index = from; index < to && index < envelope.length; index += 1) {
      if (envelope[index] > peak) peak = envelope[index]
    }
    heights.push(Math.round(12 + peak * 88))
  }
  return heights
}

export function envelopeToLoopingBars(
  envelope: PeakEnvelope,
  barCount: number,
  durationSeconds: number,
): number[] {
  const bars = Math.max(1, Math.floor(barCount))
  if (envelope.length === 0 || durationSeconds <= 0) return []

  const sourceSeconds = envelope.length * PEAK_BUCKET_SECONDS
  const heights: number[] = []
  for (let bar = 0; bar < bars; bar += 1) {
    const time = ((bar / bars) * durationSeconds) % sourceSeconds
    const index = Math.min(envelope.length - 1, Math.floor(time / PEAK_BUCKET_SECONDS + 1e-9))
    heights.push(Math.round(12 + envelope[index] * 88))
  }
  return heights
}
