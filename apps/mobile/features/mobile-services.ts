import {
  BITRATE_PRESETS,
  ELEMENTS,
  MAX_GAP,
  MAX_TRAVELER_NAME,
  MIN_GAP,
  PROGRESS_BAR_PLACEMENTS,
  RESOLUTION_PRESETS,
  defaultLayout,
  isBgmFileName,
  isLayoutAllowed,
  isTravelerCount,
  layoutCapacity,
  layoutsFor,
  resolveOrder,
  sanitizeOrder,
  elementOfCharacter,
  type Element,
  type GridLayout,
  type Project,
  type ProjectSummary,
  type Traveler,
} from '@teyvat-reel/domain'
import { parseProjectDocument, type ProjectDocument } from '@teyvat-reel/project-format'
import type {
  ExportTaskSnapshot,
  LibraryView,
  PlatformResult,
} from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import { getMobilePlatform } from '@/platform/mobile-platform'
import {
  cleanUnreferencedMobileCards,
  cropMobileCardImage,
  inspectMobileCardImage,
  pickMobileCardImage,
  removeMobileCardImage,
  withTravelerCard,
  type MobileTravelerCard,
} from './mobile-cards'
import {
  buildMobileExportPlan,
  type MobileExportPlan,
  type MobileExportSpecification,
} from './mobile-export-plan'
import { mobileNative } from '@/platform/mobile-runtime'
import type { MobilePreviewSnapshot, MobilePreviewSurfaceRect } from '../platform/mobile-preview'

const ACTIVE_PROJECT_KEY = 'tr:activeProjectId'
const bgmAutoHandledProjects = new Set<string>()

function platform() {
  return getMobilePlatform()
}

async function cleanMobileCardFiles(): Promise<void> {
  const summaries = await platform().projects.list()
  if (!summaries.ok) return
  await cleanUnreferencedMobileCards(summaries.value, async (id) => {
    const document = await platform().projects.read(id)
    if (!document.ok) return document
    return ok(document.value.content)
  })
}

export function setActiveProjectId(id: string): void {
  uni.setStorageSync(ACTIVE_PROJECT_KEY, id)
}

export function activeProjectId(): string | null {
  const raw = uni.getStorageSync(ACTIVE_PROJECT_KEY)
  return typeof raw === 'string' && raw.length > 0 ? raw : null
}

export function navigateTo(path: string): void {
  uni.navigateTo({ url: path })
}

export function redirectTo(path: string): void {
  uni.redirectTo({ url: path })
}

export function switchTab(path: string): void {
  uni.switchTab({ url: path })
}

export function toast(message: string): void {
  uni.showToast({ title: message, icon: 'none', duration: 2600 })
}

export async function listProjectSummaries(): Promise<PlatformResult<ProjectSummary[]>> {
  return platform().projects.list()
}

export async function createProject(
  name: string,
  travelerCount: number,
): Promise<PlatformResult<ProjectDocument>> {
  return platform().projects.create({ name, travelerCount })
}

export async function loadProject(id: string): Promise<PlatformResult<ProjectDocument>> {
  return platform().projects.read(id)
}

export async function saveProjectContent(
  document: ProjectDocument,
  content: Project,
): Promise<PlatformResult<ProjectDocument>> {
  try {
    const next = parseProjectDocument({
      ...document,
      content,
      updatedAt: new Date().toISOString(),
    })
    const saved = await platform().projects.save(next)
    if (saved.ok) await cleanMobileCardFiles()
    return saved
  } catch (error) {
    return fail(
      'INVALID_INPUT',
      '项目暂时无法保存，请稍后重试。',
      error instanceof Error ? error.message : 'save-content',
    )
  }
}

export async function saveDocumentDocument(
  document: ProjectDocument,
): Promise<PlatformResult<ProjectDocument>> {
  try {
    const saved = await platform().projects.save(parseProjectDocument(document))
    if (saved.ok) await cleanMobileCardFiles()
    return saved
  } catch (error) {
    return fail(
      'INVALID_INPUT',
      '项目设置暂时无法保存，请稍后重试。',
      error instanceof Error ? error.message : 'save-document',
    )
  }
}

export async function renameProject(
  id: string,
  name: string,
): Promise<PlatformResult<ProjectSummary>> {
  return platform().projects.rename(id, name)
}

export async function deleteProject(id: string): Promise<PlatformResult<null>> {
  const removed = await platform().projects.delete(id)
  if (removed.ok) {
    if (activeProjectId() === id) uni.removeStorageSync(ACTIVE_PROJECT_KEY)
    await cleanMobileCardFiles()
  }
  return removed
}

export async function loadLibrary(): Promise<PlatformResult<LibraryView>> {
  const library = platform().library
  const access = await library.checkAuthorization()
  if (!access.ok) return access
  if (access.value.state !== 'granted') {
    const view: LibraryView = {
      access: access.value,
      items: [],
      issues: [],
      scannedAt: new Date().toISOString(),
    }
    return ok(view)
  }
  const existing = library.latestView()
  if (existing !== null && existing.access.state === 'granted') return ok(existing)
  return library.scan()
}

export async function chooseLibraryDirectory(): Promise<PlatformResult<LibraryView | null>> {
  return platform().library.chooseDirectory()
}

export async function rescanLibrary(): Promise<PlatformResult<LibraryView>> {
  return platform().library.scan()
}

export async function getMobileVideoThumbnails(
  assetId: string,
  timesMs: readonly number[],
): Promise<PlatformResult<Record<string, string>>> {
  const result = await mobileNative.getVideoThumbnails(assetId, timesMs)
  if (!result.ok) return result
  const frames: Record<string, string> = {}
  for (const frame of result.value.frames ?? []) {
    if (
      typeof frame.timeMs === 'number' &&
      typeof frame.dataUri === 'string' &&
      frame.dataUri.startsWith('data:image/')
    ) {
      frames[String(frame.timeMs)] = frame.dataUri
    }
  }
  return ok(frames)
}

export async function getMobileAudioWaveform(
  assetId: string,
  buckets: number,
  mode: 'peak' | 'rms',
): Promise<PlatformResult<number[]>> {
  const result = await mobileNative.getAudioWaveform(assetId, buckets, mode)
  if (!result.ok) return result
  const peaks: number[] = []
  for (const value of result.value.peaks ?? []) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      peaks.push(Math.max(2, Math.min(100, Math.round(value))))
    }
  }
  return ok(peaks)
}

export interface MobileCharacterChoice {
  readonly id: string
  readonly label: string
  readonly element: string
  readonly hasVoice: boolean
}

export function clipCharacterChoices(view: LibraryView | null): MobileCharacterChoice[] {
  if (view === null) return []
  const voiced = new Set<string>()
  for (const item of view.items) {
    if (item.kind === 'voice' && item.available) {
      voiced.add(item.character ?? item.label)
    }
  }
  const seen = new Set<string>()
  const choices: MobileCharacterChoice[] = []
  for (const item of view.items) {
    if (item.kind !== 'clip' || !item.available) continue
    const character = (item.character ?? item.label).trim()
    if (character === '' || seen.has(character)) continue
    seen.add(character)
    const inferred = elementOfCharacter(character)
    const group = item.group ?? ''
    const element = inferred ?? (ELEMENTS.includes(group as Element) ? group : '')
    choices.push({
      id: character,
      label: character,
      element,
      hasVoice: voiced.has(character),
    })
  }
  return choices
}

export function characterDisplayName(character: string, view: LibraryView | null): string {
  if (view === null) return character
  for (const item of view.items) {
    if (item.kind !== 'clip' || !item.available) continue
    if ((item.character ?? item.label) === character) return item.character ?? item.label
  }
  return character
}

export function applyPick(
  content: Project,
  travelerIndex: number,
  element: Element,
  clipId: string,
): Project {
  if (travelerIndex < 0 || travelerIndex >= content.travelers.length) return content
  const travelers = content.travelers.map((traveler, index) => {
    if (index !== travelerIndex) return traveler
    const picks: Record<string, string> = {}
    for (const item of ELEMENTS) {
      picks[item] = item === element ? clipId.trim() : (traveler.picks[item] ?? '')
    }
    return { ...traveler, picks }
  })
  return sanitizeOrder({ ...content, travelers })
}

export function applyTravelerName(content: Project, travelerIndex: number, name: string): Project {
  const trimmed = name.trim().slice(0, MAX_TRAVELER_NAME)
  if (trimmed.length === 0) return content
  return {
    ...content,
    travelers: content.travelers.map((traveler, index) =>
      index === travelerIndex ? { ...traveler, name: trimmed } : traveler,
    ),
  }
}

export function applyTravelerCard(
  content: Project,
  travelerIndex: number,
  card: MobileTravelerCard | null,
): Project {
  return withTravelerCard(content, travelerIndex, card)
}

export { cropMobileCardImage, inspectMobileCardImage, pickMobileCardImage, removeMobileCardImage }

export function applyLayout(content: Project, layout: GridLayout): Project {
  const capacity = layoutCapacity(content.layout)
  if (capacity < content.travelers.length || !isLayoutAllowed(layout)) return content
  const allowed = layoutsFor(capacity).some(
    (candidate) => candidate.columns === layout.columns && candidate.rows === layout.rows,
  )
  if (!allowed) return content
  return { ...content, layout: { columns: layout.columns, rows: layout.rows } }
}

export function applyTravelerCount(content: Project, count: number): Project {
  if (!isTravelerCount(count) || count < content.travelers.length) return content
  if (layoutCapacity(content.layout) === count) return content
  const layout = defaultLayout(count)
  if (layout === null) return content
  return { ...content, layout }
}

function nextTravelerId(content: Project): string {
  let attempt = 0
  while (attempt < 64) {
    const stamp = Date.now().toString(16).slice(-8).padStart(8, '0')
    const random = Math.floor(Math.random() * 0x1_0000_0000)
      .toString(16)
      .slice(-8)
      .padStart(8, '0')
    const candidate = `${stamp}${random}`.slice(-12)
    if (!content.travelers.some((traveler) => traveler.id === candidate)) return candidate
    attempt += 1
  }
  return Date.now().toString(16).slice(-12).padStart(12, '0')
}

export function addTraveler(content: Project, name: string): Project {
  const trimmed = name.trim().slice(0, MAX_TRAVELER_NAME)
  if (trimmed.length === 0 || content.travelers.length >= layoutCapacity(content.layout)) {
    return content
  }
  const traveler: Traveler = {
    id: nextTravelerId(content),
    name: trimmed,
    card: null,
    picks: {
      风: '',
      火: '',
      岩: '',
      雷: '',
      草: '',
      水: '',
      冰: '',
    },
  }
  return { ...content, travelers: [...content.travelers, traveler] }
}

export function removeTraveler(content: Project, travelerId: string): Project {
  if (!content.travelers.some((traveler) => traveler.id === travelerId)) return content
  return sanitizeOrder({
    ...content,
    travelers: content.travelers.filter((traveler) => traveler.id !== travelerId),
  })
}

export function moveTraveler(content: Project, travelerId: string, delta: -1 | 1): Project {
  const travelers = [...content.travelers]
  const index = travelers.findIndex((traveler) => traveler.id === travelerId)
  const target = index + delta
  if (index < 0 || target < 0 || target >= travelers.length) return content
  const current = travelers[index]
  const adjacent = travelers[target]
  if (current === undefined || adjacent === undefined) return content
  travelers[index] = adjacent
  travelers[target] = current
  return { ...content, travelers }
}

export function batchOrderForElement(
  content: Project,
  element: Element,
  view: LibraryView | null,
): string[] {
  const counts = new Map<string, number>()
  for (const traveler of content.travelers) {
    const character = (traveler.picks[element] ?? '').trim()
    if (character === '') continue
    counts.set(character, (counts.get(character) ?? 0) + 1)
  }
  const names = new Map<string, string>()
  for (const character of counts.keys()) {
    names.set(character, characterDisplayName(character, view))
  }
  return resolveOrder(content.order[element], counts, names)
}

export function moveBatch(
  content: Project,
  element: Element,
  character: string,
  delta: -1 | 1,
  view: LibraryView | null,
): Project {
  const order = batchOrderForElement(content, element, view)
  const index = order.indexOf(character)
  const target = index + delta
  if (index < 0 || target < 0 || target >= order.length) return content
  const current = order[index]
  const adjacent = order[target]
  if (current === undefined || adjacent === undefined) return content
  order[index] = adjacent
  order[target] = current
  return {
    ...content,
    order: { ...content.order, [element]: order },
  }
}

export function applyGap(content: Project, gap: number): Project {
  const clamped = Math.min(MAX_GAP, Math.max(MIN_GAP, Math.round(gap)))
  return { ...content, gap: clamped }
}

export function moveElement(content: Project, index: number, delta: -1 | 1): Project {
  const next = [...content.elementOrder]
  const target = index + delta
  if (target < 0 || target >= next.length) return content
  const item = next[index]
  const other = next[target]
  if (item === undefined || other === undefined) return content
  next[index] = other
  next[target] = item
  return { ...content, elementOrder: next }
}

export function applyBgm(content: Project, fileName: string | null): Project {
  if (fileName === null) return { ...content, bgm: null }
  if (!isBgmFileName(fileName)) return content
  return { ...content, bgm: fileName }
}

export function applyBgmGain(content: Project, gainDb: number): Project {
  const clamped = Math.min(0, Math.max(-40, Math.round(gainDb)))
  return { ...content, bgmGainDb: clamped }
}

export function resetMobileBgmAutoSelection(projectId: string): void {
  bgmAutoHandledProjects.delete(projectId)
}

export function markMobileBgmSelectionHandled(projectId: string): void {
  bgmAutoHandledProjects.add(projectId)
}

export async function ensureDefaultMobileBgm(
  document: ProjectDocument,
  view: LibraryView | null,
): Promise<PlatformResult<ProjectDocument>> {
  if (
    bgmAutoHandledProjects.has(document.id) ||
    document.content.bgm !== null ||
    view === null ||
    view.access.state !== 'granted'
  ) {
    return ok(document)
  }
  const first = view.items.find((item) => item.kind === 'bgm' && item.available)
  if (first === undefined) return ok(document)
  const next = applyBgm(document.content, first.label)
  if (next === document.content) return ok(document)
  const saved = await saveProjectContent(document, next)
  if (saved.ok) markMobileBgmSelectionHandled(document.id)
  return saved
}

export function cycleProgressPlacement(content: Project): Project {
  const index = PROGRESS_BAR_PLACEMENTS.indexOf(content.progressBarPlacement)
  const next = PROGRESS_BAR_PLACEMENTS[(index + 1) % PROGRESS_BAR_PLACEMENTS.length] ?? 'off'
  return { ...content, progressBarPlacement: next }
}

export function cycleResolution(document: ProjectDocument): ProjectDocument {
  const index = RESOLUTION_PRESETS.findIndex(
    (preset) => preset.id === document.exportSettings.resolution,
  )
  const next = RESOLUTION_PRESETS[(index + 1) % RESOLUTION_PRESETS.length]
  if (next === undefined) return document
  return {
    ...document,
    exportSettings: { ...document.exportSettings, resolution: next.id },
  }
}

export function cycleFrameRate(document: ProjectDocument): ProjectDocument {
  const next = document.exportSettings.frameRate === 30 ? 60 : 30
  return { ...document, exportSettings: { ...document.exportSettings, frameRate: next } }
}

export function cycleBitrate(document: ProjectDocument): ProjectDocument {
  const index = BITRATE_PRESETS.findIndex(
    (preset) => preset.id === document.exportSettings.bitratePreset,
  )
  const next = BITRATE_PRESETS[(index + 1) % BITRATE_PRESETS.length]
  if (next === undefined) return document
  return {
    ...document,
    exportSettings: { ...document.exportSettings, bitratePreset: next.id },
  }
}

export { ELEMENTS }

export function currentPlan(
  document: ProjectDocument,
  view: LibraryView | null,
): PlatformResult<MobileExportPlan> {
  return buildMobileExportPlan(document, view)
}

export async function prepareMobileExport(
  document: ProjectDocument,
): Promise<PlatformResult<MobileExportSpecification>> {
  return platform().export.prepareExport(document)
}

export async function startMobilePreview(
  plan: MobileExportPlan,
  projectId: string,
  projectRevision: string,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.startPreview(plan, projectId, projectRevision)
}

export async function getMobilePreviewTask(
  taskId: string,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.getPreviewTask(taskId)
}

export async function seekMobilePreview(
  taskId: string,
  positionMs: number,
  scrubbing: boolean,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.seekPreview(taskId, positionMs, scrubbing)
}

export async function setMobilePreviewPlaying(
  taskId: string,
  playing: boolean,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.setPreviewPlaying(taskId, playing)
}

export async function attachMobilePreviewSurface(
  taskId: string,
  rect: MobilePreviewSurfaceRect,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.attachPreviewSurface(taskId, rect)
}

export async function detachMobilePreviewSurface(
  taskId: string,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.detachPreviewSurface(taskId)
}

export async function releaseMobilePreviewTask(
  taskId: string,
): Promise<PlatformResult<MobilePreviewSnapshot>> {
  return platform().preview.releasePreviewTask(taskId)
}

export async function startMobileExport(
  document: ProjectDocument,
  preparedPlan?: MobileExportPlan,
): Promise<PlatformResult<ExportTaskSnapshot>> {
  return platform().export.startExport(
    {
      document,
      projectId: document.id,
      projectRevision: document.updatedAt,
    },
    preparedPlan,
  )
}

export async function getMobileExportTask(
  taskId: string,
): Promise<PlatformResult<ExportTaskSnapshot>> {
  return platform().export.getExportTask(taskId)
}

export async function cancelMobileExport(
  taskId: string,
): Promise<PlatformResult<ExportTaskSnapshot>> {
  return platform().export.cancelExport(taskId)
}

export async function saveMobileExport(
  taskId: string,
): Promise<PlatformResult<ExportTaskSnapshot>> {
  return platform().export.saveExportResult(taskId)
}
