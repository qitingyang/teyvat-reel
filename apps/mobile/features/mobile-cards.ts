import {
  isCardFileName,
  type CardCrop,
  type Project,
  type ProjectSummary,
  type Traveler,
} from '@teyvat-reel/domain'
import type { PlatformResult } from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import { mobileNative } from '@/platform/mobile-runtime'

interface MobileCardImageInfo {
  readonly width: number
  readonly height: number
  readonly previewDataUri: string
}

export interface MobileTravelerCard {
  readonly card: string
  readonly cardSource: string
  readonly cardCrop: CardCrop
}

/** 图片由原生插件复制到应用私有目录，项目 JSON 只保存裸文件名，不记录来源 URI。 */
export async function pickMobileCardImage(): Promise<PlatformResult<string | null>> {
  const picked = await mobileNative.pickCardImage()
  if (!picked.ok) return picked
  if (picked.value === null || picked.value === undefined) return ok(null)
  const fileName = picked.value.fileName
  if (!isCardFileName(fileName)) {
    return fail('UNKNOWN', '无法保存名片，请重试。', 'badcardname')
  }
  return ok(fileName)
}

export async function inspectMobileCardImage(
  fileName: string,
): Promise<PlatformResult<MobileCardImageInfo>> {
  if (!isCardFileName(fileName)) {
    return fail('INVALID_INPUT', '当前名片无法使用，请重新选择。')
  }
  const inspected = await mobileNative.inspectCardImage(fileName)
  if (!inspected.ok) return inspected
  const info = inspected.value
  if (
    !Number.isFinite(info.width) ||
    !Number.isFinite(info.height) ||
    info.width <= 0 ||
    info.height <= 0 ||
    typeof info.previewDataUri !== 'string' ||
    !info.previewDataUri.startsWith('data:image/')
  ) {
    return fail('UNKNOWN', '无法打开所选名片，请重新选择。', 'badcardimage')
  }
  return ok({
    width: Math.round(info.width),
    height: Math.round(info.height),
    previewDataUri: info.previewDataUri,
  })
}

export async function cropMobileCardImage(
  sourceFileName: string,
  crop: CardCrop,
): Promise<PlatformResult<string>> {
  if (!isCardFileName(sourceFileName)) {
    return fail('INVALID_INPUT', '名片原图无法使用，请重新选择。')
  }
  if (
    !Number.isFinite(crop.x) ||
    !Number.isFinite(crop.y) ||
    !Number.isFinite(crop.width) ||
    !Number.isFinite(crop.height) ||
    crop.width <= 0 ||
    crop.height <= 0 ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.x + crop.width > 1.000001 ||
    crop.y + crop.height > 1.000001
  ) {
    return fail('INVALID_INPUT', '名片裁剪范围不合适，请调整后重试。')
  }
  const cropped = await mobileNative.cropCardImage(sourceFileName, crop)
  if (!cropped.ok) return cropped
  if (!isCardFileName(cropped.value.fileName)) {
    return fail('UNKNOWN', '无法保存裁剪后的名片，请重试。', 'badcroppedcard')
  }
  return ok(cropped.value.fileName)
}

export async function removeMobileCardImage(fileName: string): Promise<PlatformResult<null>> {
  if (!isCardFileName(fileName)) return ok(null)
  const removed = await mobileNative.removeCardImage(fileName)
  if (!removed.ok) {
    if (removed.error.code === 'NOT_FOUND') return ok(null)
    return removed
  }
  return ok(null)
}

export function withTravelerCard(
  content: Project,
  travelerIndex: number,
  card: MobileTravelerCard | null,
): Project {
  return {
    ...content,
    travelers: content.travelers.map((traveler, index) => {
      if (index !== travelerIndex) return traveler
      const base: Traveler = {
        id: traveler.id,
        name: traveler.name,
        card: card?.card ?? null,
        picks: traveler.picks,
      }
      if (card !== null) {
        base.cardSource = card.cardSource
        base.cardCrop = card.cardCrop
      }
      return base
    }),
  }
}

function addCardFile(files: string[], fileName: string): void {
  if (!files.includes(fileName)) files.push(fileName)
}

function collectProjectCardFiles(document: Project): string[] {
  const files: string[] = []
  for (const traveler of document.travelers) {
    if (traveler.card !== null) addCardFile(files, traveler.card)
    if (traveler.cardSource !== undefined) addCardFile(files, traveler.cardSource)
  }
  return files
}

export async function cleanUnreferencedMobileCards(
  summaries: readonly ProjectSummary[],
  readProject: (id: string) => Promise<PlatformResult<Project>>,
): Promise<void> {
  const referenced: string[] = []
  for (const summary of summaries) {
    const project = await readProject(summary.id)
    // 任一项目无法读取时无法证明文件未被引用，宁可跳过本次清理。
    if (!project.ok) return
    for (const fileName of collectProjectCardFiles(project.value)) addCardFile(referenced, fileName)
  }

  await mobileNative.cleanupCardImages(referenced)
}
