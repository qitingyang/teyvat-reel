import { FilePathSource, Input, MP3, MP4 } from 'mediabunny'

export class MediaProbeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MediaProbeError'
  }
}

async function assertFormat(
  input: Input,
  expected: typeof MP4 | typeof MP3,
  wrongFormatMessage: string,
): Promise<void> {
  try {
    if ((await input.getFormat()) !== expected) throw new MediaProbeError(wrongFormatMessage)
  } catch {
    throw new MediaProbeError(wrongFormatMessage)
  }
}

export async function probeCustomClip(filePath: string): Promise<number> {
  const input = new Input({ source: new FilePathSource(filePath), formats: [MP4] })
  try {
    await assertFormat(input, MP4, '请选择 MP4 视频片段。')

    let track
    try {
      track = await input.getPrimaryVideoTrack()
    } catch {
      throw new MediaProbeError('片段无法打开，可能已损坏，请更换文件后重试。')
    }
    if (track === null) {
      throw new MediaProbeError('所选视频没有可播放的画面，请更换文件后重试。')
    }

    try {
      const codec = await track.getCodec()
      const internalCodecId = await track.getInternalCodecId()
      if (codec !== 'avc' || internalCodecId !== 'avc1') {
        throw new MediaProbeError('视频需要是 H.264/AVC 格式的 MP4，请更换文件后重试。')
      }
      const duration = await track.computeDuration()
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new MediaProbeError('无法识别视频，请更换文件后重试。')
      }
      return duration
    } catch (error) {
      if (error instanceof MediaProbeError) throw error
      throw new MediaProbeError('片段无法打开，可能已损坏，请更换文件后重试。')
    }
  } finally {
    input.dispose()
  }
}

export async function probeCustomVoice(filePath: string): Promise<number> {
  const input = new Input({ source: new FilePathSource(filePath), formats: [MP3] })
  try {
    await assertFormat(input, MP3, '请选择 MP3 语音文件。')

    let track
    try {
      track = await input.getPrimaryAudioTrack()
    } catch {
      throw new MediaProbeError('语音无法打开，可能已损坏，请更换文件后重试。')
    }
    if (track === null) {
      throw new MediaProbeError('所选文件没有可播放的声音，请更换文件后重试。')
    }

    try {
      const codec = await track.getCodec()
      if (codec !== 'mp3') throw new MediaProbeError('语音需要是 MP3 格式，请更换文件后重试。')
      const duration = await track.computeDuration()
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new MediaProbeError('无法识别语音，请更换文件后重试。')
      }
      return duration
    } catch (error) {
      if (error instanceof MediaProbeError) throw error
      throw new MediaProbeError('语音无法打开，可能已损坏，请更换文件后重试。')
    }
  } finally {
    input.dispose()
  }
}
