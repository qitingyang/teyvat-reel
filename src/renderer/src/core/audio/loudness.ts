/** BS.1770 积分响度与 4 倍过采样真峰值；不可测的指标用 `-Infinity` 表示。 */
export interface LoudnessResult {
  integratedLufs: number
  truePeakDbtp: number
}

const ABSOLUTE_GATE_LUFS = -70
const RELATIVE_GATE_LU = 10
const BLOCK_SECONDS = 0.4
const BLOCK_STEP_SECONDS = 0.1
const OVERSAMPLE_FACTOR = 4
const TRUE_PEAK_TAPS = 16

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

function highShelf(fs: number): Biquad {
  const f0 = 1681.974450955533
  const gainDb = 3.999843853973347
  const q = 0.7071752369554196
  const k = Math.tan((Math.PI * f0) / fs)
  const vh = 10 ** (gainDb / 20)
  const vb = vh ** 0.4996667741545416
  const a0 = 1 + k / q + k * k
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  }
}

function highPass(fs: number): Biquad {
  const f0 = 38.13547087602444
  const q = 0.5003270373238773
  const k = Math.tan((Math.PI * f0) / fs)
  const a0 = 1 + k / q + k * k
  return {
    b0: 1 / a0,
    b1: -2 / a0,
    b2: 1 / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  }
}

function applyBiquad(input: Float32Array, coefficients: Biquad): Float32Array {
  const output = new Float32Array(input.length)
  const { b0, b1, b2, a1, a2 } = coefficients
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  for (let index = 0; index < input.length; index += 1) {
    const x0 = input[index]
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    output[index] = y0
    x2 = x1
    x1 = x0
    y2 = y1
    y1 = y0
  }
  return output
}

function kWeight(channel: Float32Array, sampleRate: number): Float32Array {
  return applyBiquad(applyBiquad(channel, highShelf(sampleRate)), highPass(sampleRate))
}

function blockEnergies(weighted: Float32Array[], sampleRate: number): number[] {
  const blockLength = Math.max(1, Math.round(BLOCK_SECONDS * sampleRate))
  const stepLength = Math.max(1, Math.round(BLOCK_STEP_SECONDS * sampleRate))
  const frames = weighted[0]?.length ?? 0

  if (frames < blockLength) {
    let total = 0
    for (const channel of weighted) {
      for (let index = 0; index < channel.length; index += 1) total += channel[index] ** 2
    }
    return frames > 0 ? [total / Math.max(1, frames)] : []
  }

  const energies: number[] = []
  for (const channel of weighted) {
    const prefix = new Float64Array(channel.length + 1)
    for (let index = 0; index < channel.length; index += 1) {
      prefix[index + 1] = prefix[index] + channel[index] ** 2
    }
    for (let start = 0; start + blockLength <= channel.length; start += stepLength) {
      const energy = (prefix[start + blockLength] - prefix[start]) / blockLength
      const slot = start / stepLength
      energies[slot] = (energies[slot] ?? 0) + energy
    }
  }
  return energies
}

function toLufs(energy: number): number {
  return -0.691 + 10 * Math.log10(energy)
}

function integratedLoudness(weighted: Float32Array[], sampleRate: number): number {
  const energies = blockEnergies(weighted, sampleRate)
  if (energies.length === 0) return -Infinity

  const gated = energies.filter((energy) => energy > 0 && toLufs(energy) > ABSOLUTE_GATE_LUFS)
  if (gated.length === 0) return -Infinity

  const absoluteAverage = gated.reduce((sum, energy) => sum + energy, 0) / gated.length
  const relativeGate = toLufs(absoluteAverage) - RELATIVE_GATE_LU
  const relativeGated = gated.filter((energy) => toLufs(energy) > relativeGate)
  if (relativeGated.length === 0) return -Infinity

  const average = relativeGated.reduce((sum, energy) => sum + energy, 0) / relativeGated.length
  return toLufs(average)
}

function phaseKernels(): Float64Array[] {
  const kernels: Float64Array[] = []
  const half = TRUE_PEAK_TAPS / 2
  for (let phase = 1; phase < OVERSAMPLE_FACTOR; phase += 1) {
    const fraction = phase / OVERSAMPLE_FACTOR
    const kernel = new Float64Array(TRUE_PEAK_TAPS)
    let sum = 0
    for (let tap = 0; tap < TRUE_PEAK_TAPS; tap += 1) {
      const distance = tap - half + 1 - fraction
      const sinc = distance === 0 ? 1 : Math.sin(Math.PI * distance) / (Math.PI * distance)
      const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (tap + 0.5)) / TRUE_PEAK_TAPS)
      kernel[tap] = sinc * window
      sum += kernel[tap]
    }
    for (let tap = 0; tap < TRUE_PEAK_TAPS; tap += 1) kernel[tap] /= sum
    kernels.push(kernel)
  }
  return kernels
}

let cachedKernels: Float64Array[] | null = null

function truePeak(channels: Float32Array[]): number {
  const kernels = (cachedKernels ??= phaseKernels())
  const half = TRUE_PEAK_TAPS / 2
  let peak = 0

  for (const channel of channels) {
    const length = channel.length
    for (let index = 0; index < length; index += 1) {
      const sample = Math.abs(channel[index])
      if (sample > peak) peak = sample

      if (index + 1 >= length) continue
      for (const kernel of kernels) {
        let interpolated = 0
        for (let tap = 0; tap < TRUE_PEAK_TAPS; tap += 1) {
          const source = index - half + 1 + tap
          if (source < 0 || source >= length) continue
          interpolated += channel[source] * kernel[tap]
        }
        const magnitude = Math.abs(interpolated)
        if (magnitude > peak) peak = magnitude
      }
    }
  }

  return peak
}

export function measureChannelsLoudness(
  channels: Float32Array[],
  sampleRate: number,
): LoudnessResult {
  if (channels.length === 0) return { integratedLufs: -Infinity, truePeakDbtp: -Infinity }

  const weighted = channels.map((channel) => kWeight(channel, sampleRate))
  const peak = truePeak(channels)
  return {
    integratedLufs: integratedLoudness(weighted, sampleRate),
    truePeakDbtp: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
  }
}
