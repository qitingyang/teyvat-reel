import { join, resolve } from 'node:path'

const CLIPS_DIRECTORY = '角色片段'
const VOICES_DIRECTORY = '角色语音'
const ELEMENTS_DIRECTORY = '元素动画'
const BGM_DIRECTORY = 'BGM'

/** 这四个名称属于素材包格式，不能随实现调整。 */
export function packageClipsRoot(packageRoot: string): string {
  return join(resolve(packageRoot), CLIPS_DIRECTORY)
}

export function packageVoicesRoot(packageRoot: string): string {
  return join(resolve(packageRoot), VOICES_DIRECTORY)
}

export function packageElementsRoot(packageRoot: string): string {
  return join(resolve(packageRoot), ELEMENTS_DIRECTORY)
}

export function packageBgmRoot(packageRoot: string): string {
  return join(resolve(packageRoot), BGM_DIRECTORY)
}
