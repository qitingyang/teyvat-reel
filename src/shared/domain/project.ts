import { z } from 'zod'
import { isBareFileName } from './file-name'
import { MAX_GAP, MIN_GAP, isLayoutAllowed, isTravelerCount, layoutCapacity } from './layout'
import { ELEMENTS, isBgmFileName, type Element } from './library'

export const PROJECT_VERSION = 1
export const ID_PATTERN = /^[0-9a-f]{12}$/
export const MAX_TRAVELER_NAME = 20
export const MAX_PROJECT_NAME = 40
export const DEFAULT_TRAVELER_COUNT = 16
export const DEFAULT_BGM_GAIN_DB = -18

const hex12 = z.string().regex(/^[0-9a-f]{12}$/, '项目编号不正确')
const elementEnum = z.enum(ELEMENTS)
const characterName = z.string().trim()

const CARD_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

export function isCardFileName(fileName: string): boolean {
  if (!isBareFileName(fileName)) return false
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0) return false
  return CARD_IMAGE_EXTENSIONS.has(fileName.slice(dot).toLowerCase())
}

export const cardFileSchema = z
  .string()
  .min(1, '请选择 UID 卡图片')
  .refine(isCardFileName, '请选择 PNG、JPG 或 WEBP 格式的 UID 卡图片')

const travelerSchema = z
  .object({
    id: hex12,
    name: z.string().trim().min(1, '昵称不能为空').max(MAX_TRAVELER_NAME, '昵称最多 20 个字符'),
    card: cardFileSchema.nullable(),
    picks: z.record(elementEnum, characterName),
  })
  .strict()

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

const layoutSchema = z
  .object({
    columns: z.number().int('列数必须是整数').positive('列数必须大于 0'),
    rows: z.number().int('行数必须是整数').positive('行数必须大于 0'),
  })
  .strict()

export function missingPicks(traveler: Traveler): Element[] {
  return ELEMENTS.filter((element) => (traveler.picks[element] ?? '').trim() === '')
}

export const projectSchema = z
  .object({
    version: z.literal(PROJECT_VERSION),
    travelers: z.array(travelerSchema),
    order: orderSchema,
    elementOrder: elementOrderSchema,
    layout: layoutSchema,
    gap: gapSchema,
    bgm: bgmFileSchema,
    bgmGainDb: bgmGainSchema,
  })
  .strict()
  .refine((project) => isTravelerCount(layoutCapacity(project.layout)), {
    message: '当前人数不支持这种排列方式，请重新选择',
    path: ['layout'],
  })
  .refine((project) => isLayoutAllowed(project.layout), {
    message: '当前人数不支持这种排列方式，请重新选择',
    path: ['layout'],
  })
  .refine((project) => project.travelers.length <= layoutCapacity(project.layout), {
    message: '当前人数放不下这么多旅行者，请调整人数或排列方式',
    path: ['travelers'],
  })
  .refine(
    (project) =>
      new Set(project.travelers.map((traveler) => traveler.id)).size === project.travelers.length,
    '旅行者不能重复',
  )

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
