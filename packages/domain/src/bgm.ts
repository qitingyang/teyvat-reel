import type { TimelineBgmMedia, TimelineModel } from './timeline'

/** BGM 从时间线 0 秒开始循环铺满，结尾 1.5 秒线性淡出。 */
export const BGM_FADE_OUT_SECONDS = 1.5

export interface BgmPlan {
  assetId: string
  fileName: string
  start: 0
  duration: number
  sourceDuration: number
  loop: true
  fadeOutSeconds: number
  gainDb: number
}

export interface BgmSetting {
  fileName: string
  gainDb: number
}

export function calculateBgmPlan(
  timeline: Pick<TimelineModel, 'totalDuration'>,
  media: Pick<TimelineBgmMedia, 'fileName' | 'assetId' | 'duration'> | null,
  bgm: BgmSetting | null,
): BgmPlan | null {
  if (bgm === null || media === null || media.assetId === null) return null
  if (bgm.fileName !== media.fileName) return null
  if (media.duration === null || !Number.isFinite(media.duration) || media.duration <= 0) {
    return null
  }
  if (!(timeline.totalDuration > 0)) return null
  return {
    assetId: media.assetId,
    fileName: media.fileName,
    start: 0,
    duration: timeline.totalDuration,
    sourceDuration: media.duration,
    loop: true,
    fadeOutSeconds: BGM_FADE_OUT_SECONDS,
    gainDb: bgm.gainDb,
  }
}
