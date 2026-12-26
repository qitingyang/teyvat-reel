import { z } from 'zod'
import { isBareFileName } from './file-name'
import { MAX_GAP, MIN_GAP, isLayoutAllowed, isTravelerCount, layoutCapacity } from './layout'
import { ELEMENTS, isBgmFileName, type Element } from './library'
import { DEFAULT_PROGRESS_BAR_PLACEMENT, PROGRESS_BAR_PLACEMENTS } from './progress-bar'

/** 旧版单文件项目内容的 version 字面量；新文档的版本在 formatVersion。 */
export const LEGACY_PROJECT_VERSION = 1
export const ID_PATTERN = /^[0-9a-f]{12}$/
export const MAX_TRAVELER_NAME = 20
export const MAX_PROJECT_NAME = 40
export const DEFAULT_TRAVELER_COUNT = 16
export const DEFAULT_BGM_GAIN_DB = -18

const hex12 = z.string().regex(/^[0-9a-f]{12}$/, '项目编号不正确')
const elementEnum = z.enum(ELEMENTS)
const characterName = z.string().trim()

export const CARD_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'] as const
export type CardImageExtension = (typeof CARD_IMAGE_EXTENSIONS)[number]

const CARD_IMAGE_EXTENSION_SET = new Set<string>(CARD_IMAGE_EXTENSIONS)

export function isCardFileName(fileName: string): boolean {
  if (!isBareFileName(fileName)) return false
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) return false
  return CARD_IMAGE_EXTENSION_SET.has(fileName.slice(dot).toLowerCase())
}

export const cardFileSchema = z
  .string()
  .min(1, '请选择名片图片')
  .refine(isCardFileName, '请选择 PNG、JPG 或 WEBP 格式的名片图片')

const cardCropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .strict()
  .refine((crop) => crop.x + crop.width <= 1.000001, '名片裁剪范围不正确')
  .refine((crop) => crop.y + crop.height <= 1.000001, '名片裁剪范围不正确')

const travelerSchema = z
  .object({
    id: hex12,
    name: z.string().trim().min(1, '昵称不能为空').max(MAX_TRAVELER_NAME, '昵称最多 20 个字符'),
    card: cardFileSchema.nullable(),
    cardSource: cardFileSchema.optional(),
    cardCrop: cardCropSchema.optional(),
    picks: z.record(elementEnum, characterName),
  })
  .strict()
  .refine((traveler) => traveler.cardCrop === undefined || traveler.cardSource !== undefined, {
    message: '名片原图信息不完整',
    path: ['cardSource'],
  })

const characterOrder = z.array(z.string().trim().min(1))
const orderSchema = z
  .object({
    风: characterOrder.optional(),
    火: characterOrder.optional(),
    岩: characterOrder.optional(),
    雷: characterOrder.optional(),
    草: characterOrder.optional(),
    水: characterOrder.optional(),
    冰: characterOrder.optional(),
  })
  .strict()
const elementOrderSchema = z.array(elementEnum)

const gapSchema = z
  .number()
  .int('间距必须是整数')
  .min(MIN_GAP, `间距不能小于 ${MIN_GAP}`)
  .max(MAX_GAP, `间距不能大于 ${MAX_GAP}`)

const bgmFileSchema = z
  .string()
  .refine(isBgmFileName, '背景音乐必须是素材包中的 MP3 文件')
  .nullable()

const bgmGainSchema = z
  .number()
  .min(-40, '背景音乐音量不能低于 -40 dB')
  .max(0, '背景音乐音量不能高于 0 dB')

const progressBarPlacementSchema = z.enum(PROGRESS_BAR_PLACEMENTS)

const layoutSchema = z
  .object({
    columns: z.number().int('列数必须是整数').positive('列数必须大于 0'),
    rows: z.number().int('行数必须是整数').positive('行数必须大于 0'),
  })
  .strict()

export function missingPicks(traveler: Traveler): Element[] {
  return ELEMENTS.filter((element) => (traveler.picks[element] ?? '').trim() === '')
}

const projectShape = {
  travelers: z.array(travelerSchema),
  order: orderSchema,
  elementOrder: elementOrderSchema,
  layout: layoutSchema,
  gap: gapSchema,
  bgm: bgmFileSchema,
  bgmGainDb: bgmGainSchema,
  progressBarPlacement: progressBarPlacementSchema.default(DEFAULT_PROGRESS_BAR_PLACEMENT),
}

type ProjectShape = {
  travelers: { id: string }[]
  layout: { columns: number; rows: number }
}

function checkProject(project: ProjectShape, context: z.RefinementCtx): void {
  if (!isTravelerCount(layoutCapacity(project.layout))) {
    context.addIssue({
      code: 'custom',
      message: '当前人数不支持这种排列方式，请重新选择',
      path: ['layout'],
    })
  }
  if (!isLayoutAllowed(project.layout)) {
    context.addIssue({
      code: 'custom',
      message: '当前人数不支持这种排列方式，请重新选择',
      path: ['layout'],
    })
  }
  if (project.travelers.length > layoutCapacity(project.layout)) {
    context.addIssue({
      code: 'custom',
      message: '当前人数放不下这么多旅行者，请调整人数或排列方式',
      path: ['travelers'],
    })
  }
  if (new Set(project.travelers.map((traveler) => traveler.id)).size !== project.travelers.length) {
    context.addIssue({ code: 'custom', message: '旅行者不能重复' })
  }
}

/** 当前项目内容（version 由 project-format 的 formatVersion 承担）。 */
export const projectSchema = z.object(projectShape).strict().superRefine(checkProject)

/** 旧版 project.json 的完整形状，只在迁移时使用。 */
export const legacyProjectSchema = z
  .object({ version: z.literal(LEGACY_PROJECT_VERSION), ...projectShape })
  .strict()
  .superRefine(checkProject)

export function sanitizeOrder(project: Project): Project {
  const picked = new Map<Element, Set<string>>()
  for (const element of ELEMENTS) {
    picked.set(element, new Set(project.travelers.map((traveler) => traveler.picks[element])))
  }
  const order: Project['order'] = {}
  for (const element of ELEMENTS) {
    const allowed = picked.get(element)
    if (allowed === undefined) continue
    const saved = project.order[element] ?? []
    const kept: string[] = []
    for (const character of saved) {
      if (allowed.has(character) && !kept.includes(character)) kept.push(character)
    }
    if (kept.length > 0) order[element] = kept
  }
  return { ...project, order, elementOrder: resolveElementOrder(project.elementOrder) }
}

export type Traveler = z.infer<typeof travelerSchema>
export type CardCrop = z.infer<typeof cardCropSchema>
export type Project = z.infer<typeof projectSchema>
export type ProjectSummary = {
  id: string
  name: string
  updatedAt: string
  travelerCount: number
  capacity: number
  error: string | null
}

export function resolveOrder(
  saved: readonly string[] | undefined,
  counts: ReadonlyMap<string, number>,
  names: ReadonlyMap<string, string>,
): string[] {
  const kept: string[] = []
  for (const character of saved ?? []) {
    if (counts.has(character) && !kept.includes(character)) kept.push(character)
  }

  const rest = [...counts.keys()]
    .filter((character) => !kept.includes(character))
    .sort((left, right) => {
      const difference = (counts.get(right) ?? 0) - (counts.get(left) ?? 0)
      if (difference !== 0) return difference
      const leftName = names.get(left) ?? left
      const rightName = names.get(right) ?? right
      return leftName.localeCompare(rightName, 'zh-Hans-CN') || left.localeCompare(right)
    })

  return [...kept, ...rest]
}

export function resolveElementOrder(saved: readonly Element[]): Element[] {
  const known = new Set<Element>(ELEMENTS)
  const result: Element[] = []
  for (const element of saved) {
    if (known.has(element) && !result.includes(element)) result.push(element)
  }
  for (const element of ELEMENTS) {
    if (!result.includes(element)) result.push(element)
  }
  return result
}
