import { ALL_FORMATS, BlobSource, CanvasSink, Input, type WrappedCanvas } from 'mediabunny'
import { CELL_WIDTH, type Timeline, type TimelineBatch } from '@shared/domain/composition'
import { toClipUrl, toMediaAssetKey } from '@shared/domain/asset-url'
import type { FrameLocation, FrameSource } from './compositor'

const END = Symbol('end')

/** 调用方必须按时间递增读取，避免反复向后 seek。 */
interface OrderedFrames {
  frameAt(seconds: number): Promise<WrappedCanvas | null>
  dispose(): void
}

async function openOrderedFrames(url: string): Promise<OrderedFrames> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('无法打开视频文件，请检查文件是否完整后重试。')

  const input = new Input({ source: new BlobSource(await response.blob()), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (track === null) throw new Error('所选视频没有可播放的画面，请更换素材后重试。')

    const iterator = new CanvasSink(track, { fit: 'fill' }).canvases()
    let current: WrappedCanvas | null = null
    let next: WrappedCanvas | typeof END | null = null
    let disposed = false

    return {
      async frameAt(seconds) {
        if (disposed) return null
        for (;;) {
          if (next === null) {
            const result = await iterator.next()
            next = result.done === true ? END : result.value
          }
          if (next === END) return current
          if (next.timestamp > seconds) return current ?? next
          current = next
          next = null
        }
      },
      dispose() {
        if (disposed) return
        disposed = true
        void iterator.return(undefined).catch(() => undefined)
        input.dispose()
      },
    }
  } catch (cause) {
    input.dispose()
    throw cause
  }
}

export interface FrameSources {
  intro(location: FrameLocation): Promise<WrappedCanvas | null>
  batch(location: FrameLocation): Promise<WrappedCanvas | null>
  finish(batch: TimelineBatch): Promise<FrameSource | null>
  dispose(): void
}

function clipDecodeError(batch: TimelineBatch, cause: unknown): Error {
  if (batch.clip.source.kind !== 'custom') {
    return new Error('无法播放所选角色的片段，请检查素材包中的文件是否完整后重试。', { cause })
  }
  return new Error(
    `自定义角色「${batch.character}」的片段无法播放，请在自定义角色管理中替换素材后重试。`,
    { cause },
  )
}

/** 离开位置立即释放解码器；读取末帧时另开临时解码器。 */
export function createFrameSources(timeline: Timeline, finishWidth = CELL_WIDTH): FrameSources {
  const introUrls = new Map(timeline.sections.map((section) => [section.element, section.introUrl]))
  let introElement: string | null = null
  let introFrames: OrderedFrames | null = null
  let batchAssetKey: string | null = null
  let batchOwner: TimelineBatch | null = null
  let batchFrames: OrderedFrames | null = null

  const closeIntro = (): void => {
    introFrames?.dispose()
    introFrames = null
    introElement = null
  }

  const closeBatch = (): void => {
    batchFrames?.dispose()
    batchFrames = null
    batchAssetKey = null
    batchOwner = null
  }

  return {
    async intro(location) {
      if (!location.intro || location.section === null) {
        closeIntro()
        return null
      }

      if (introElement !== location.section.element) {
        closeIntro()
        const url = introUrls.get(location.section.element)
        if (url === null || url === undefined) return null
        try {
          introFrames = await openOrderedFrames(url)
        } catch (cause) {
          throw new Error('无法打开元素转场，请检查素材包中的元素动画是否完整后重试。', {
            cause,
          })
        }
        introElement = location.section.element
      }
      try {
        return (await introFrames?.frameAt(location.localTime)) ?? null
      } catch (cause) {
        closeIntro()
        throw new Error('无法播放元素转场画面，请检查素材包中的元素动画是否完整后重试。', {
          cause,
        })
      }
    },

    async batch(location) {
      const batch = location.batch
      if (batch === null) {
        closeBatch()
        return null
      }

      const assetKey = toMediaAssetKey(batch.clip.source, 'clip')
      try {
        if (batchAssetKey !== assetKey || batchOwner !== batch) {
          closeBatch()
          batchFrames = await openOrderedFrames(toClipUrl(batch.clip.source))
          batchAssetKey = assetKey
          batchOwner = batch
        }
        const frame = (await batchFrames?.frameAt(location.localTime)) ?? null
        if (frame === null && batch.clip.source.kind === 'custom') {
          throw new Error('暂时无法显示角色片段，请重试。')
        }
        return frame
      } catch (cause) {
        closeBatch()
        throw clipDecodeError(batch, cause)
      }
    },

    async finish(batch) {
      try {
        const frames = await openOrderedFrames(toClipUrl(batch.clip.source))
        try {
          const wrapped = await frames.frameAt(batch.clipDuration)
          if (wrapped === null) {
            if (batch.clip.source.kind === 'custom') {
              throw new Error('暂时无法显示角色片段，请重试。')
            }
            return null
          }
          const bitmap = await createImageBitmap(wrapped.canvas, {
            resizeWidth: finishWidth,
            resizeQuality: 'high',
          })
          return { image: bitmap, width: bitmap.width, height: bitmap.height }
        } finally {
          frames.dispose()
        }
      } catch (cause) {
        throw clipDecodeError(batch, cause)
      }
    },

    dispose() {
      closeIntro()
      closeBatch()
    },
  }
}
