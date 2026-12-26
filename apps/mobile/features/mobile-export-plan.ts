import {
  ELEMENTS,
  buildTimeline,
  calculateBgmPlan,
  calculateProgressSegments,
  calculateRenderWall,
  calculateVideoBitrate,
  progressFrameForOutput,
  resolveExportVideo,
  validateProjectForExport,
  type CompositionRenderPlan,
  type ExportValidationIssue,
  type OutputFrameSize,
  type RenderBatch,
  type RenderBgm,
  type RenderCell,
  type RenderOpening,
  type RenderProgressSegment,
  type RenderSection,
  type RenderWallInput,
  type TimelineCellModel,
  type TimelineMediaIndex,
  type TimelineModel,
  type Project,
  type TimelineOpeningModel,
  type TimelineSectionModel,
} from '@teyvat-reel/domain'
import type { ProjectDocument } from '@teyvat-reel/project-format'
import type { LibraryView, PlatformResult } from '@teyvat-reel/platform-contracts'
import { fail, ok } from '@teyvat-reel/platform-contracts'
import { buildMobileMediaIndex } from './mobile-media-index'

export type MobileExportPlan = CompositionRenderPlan

export interface MobileExportSpecification {
  readonly plan: MobileExportPlan
  readonly targetWidth: number
  readonly targetHeight: number
  readonly encoderName: string
}

export type MobileEditorTrackId = 'opening' | 'intro' | 'clip' | 'voice' | 'music'

type MobileEditorSegmentKind = 'opening' | 'intro' | 'clip' | 'voice' | 'bgm'

export interface MobileEditorSegment {
  readonly id: string
  readonly track: MobileEditorTrackId
  readonly kind: MobileEditorSegmentKind
  readonly start: number
  readonly end: number
  readonly duration: number
  readonly title: string
  readonly subtitle: string
  readonly element: string | null
  readonly character: string | null
  readonly sourceAssetId: string | null
  readonly sourceDuration: number
  readonly fadeOutSeconds: number
}

interface MobileEditorTracks {
  readonly opening: readonly MobileEditorSegment[]
  readonly intro: readonly MobileEditorSegment[]
  readonly clip: readonly MobileEditorSegment[]
  readonly voice: readonly MobileEditorSegment[]
  readonly music: readonly MobileEditorSegment[]
}

export interface MobileEditorScene {
  readonly plan: MobileExportPlan
  readonly width: number
  readonly height: number
  readonly fps: number
  readonly totalDuration: number
  readonly bgmName: string | null
  readonly sectionCount: number
  readonly travelerCount: number
  readonly tracks: MobileEditorTracks
}

type MobileNormalizeResult = {
  plan: CompositionRenderPlan | null
  error: string
}

type MobileProjectBuild = {
  plan: CompositionRenderPlan
  timeline: TimelineModel
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
] as const

function utf8Bytes(value: string): number[] {
  const encoded = encodeURIComponent(value)
  const bytes: number[] = []
  for (let index = 0; index < encoded.length; index += 1) {
    const character = encoded[index]
    if (character === '%') {
      bytes.push(Number.parseInt(encoded.slice(index + 1, index + 3), 16))
      index += 2
    } else {
      bytes.push(character.charCodeAt(0))
    }
  }
  return bytes
}

function sha256Hex(value: string): string {
  const bytes = utf8Bytes(value)
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64
  const data = new Uint8Array(paddedLength)
  data.set(bytes)
  data[bytes.length] = 0x80
  const bitLength = bytes.length * 8
  const view = new DataView(data.buffer)
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000), false)
  view.setUint32(paddedLength - 4, bitLength >>> 0, false)

  const state = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]
  const words = new Uint32Array(64)
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, false)
    }
    for (let index = 16; index < 64; index += 1) {
      const previous15 = words[index - 15] ?? 0
      const previous2 = words[index - 2] ?? 0
      const sigma0 =
        ((previous15 >>> 7) | (previous15 << 25)) ^
        ((previous15 >>> 18) | (previous15 << 14)) ^
        (previous15 >>> 3)
      const sigma1 =
        ((previous2 >>> 17) | (previous2 << 15)) ^
        ((previous2 >>> 19) | (previous2 << 13)) ^
        (previous2 >>> 10)
      words[index] = ((words[index - 16] ?? 0) + sigma0 + (words[index - 7] ?? 0) + sigma1) >>> 0
    }

    let a = state[0] ?? 0
    let b = state[1] ?? 0
    let c = state[2] ?? 0
    let d = state[3] ?? 0
    let e = state[4] ?? 0
    let f = state[5] ?? 0
    let g = state[6] ?? 0
    let h = state[7] ?? 0
    for (let index = 0; index < 64; index += 1) {
      const sum1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const choice = (e & f) ^ (~e & g)
      const temp1 = (h + sum1 + choice + (SHA256_K[index] ?? 0) + (words[index] ?? 0)) >>> 0
      const sum0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (sum0 + majority) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    state[0] = ((state[0] ?? 0) + a) >>> 0
    state[1] = ((state[1] ?? 0) + b) >>> 0
    state[2] = ((state[2] ?? 0) + c) >>> 0
    state[3] = ((state[3] ?? 0) + d) >>> 0
    state[4] = ((state[4] ?? 0) + e) >>> 0
    state[5] = ((state[5] ?? 0) + f) >>> 0
    state[6] = ((state[6] ?? 0) + g) >>> 0
    state[7] = ((state[7] ?? 0) + h) >>> 0
  }
  return state.map((part) => part.toString(16).padStart(8, '0')).join('')
}

/** 旧项目以“角色片段/相对路径”的 SHA-256 前 12 位保存片段 ID，仅用于兼容读取。 */
function legacyClipAssetId(relativeRef: string): string {
  const prefixed = relativeRef.startsWith('角色片段/') ? relativeRef : `角色片段/${relativeRef}`
  return `clip-${sha256Hex(prefixed).slice(0, 12)}`
}

/** 旧项目以原生哈希保存片段 ID；读取时映射回共享角色名，不修改磁盘文件。 */
export function normalizeLegacyProjectPicks(content: Project, view: LibraryView): Project {
  const knownCharacters = new Set<string>()
  const characterByLegacyId = new Map<string, string>()
  for (const asset of view.items) {
    if (asset.kind !== 'clip' || !asset.available) continue
    const character = asset.character ?? asset.label
    knownCharacters.add(character)
    characterByLegacyId.set(asset.id, character)
    if (asset.relativeRef !== null && asset.relativeRef.length > 0) {
      characterByLegacyId.set(legacyClipAssetId(asset.relativeRef), character)
    }
  }
  const resolveCharacter = (value: string): string => {
    const trimmed = value.trim()
    if (knownCharacters.has(trimmed)) return trimmed
    return characterByLegacyId.get(trimmed) ?? trimmed
  }

  const order: Project['order'] = {}
  for (const element of ELEMENTS) {
    const saved = content.order[element]
    if (saved === undefined) continue
    order[element] = [...new Set(saved.map(resolveCharacter))]
  }
  return {
    ...content,
    travelers: content.travelers.map((traveler) => {
      const picks = { ...traveler.picks }
      for (const element of ELEMENTS) {
        picks[element] = resolveCharacter(traveler.picks[element] ?? '')
      }
      return { ...traveler, picks }
    }),
    order,
  }
}

function renderCells(
  cells: readonly TimelineCellModel[],
  wall: RenderWallInput,
  content: CompositionRenderPlan['frame']['content'],
  gap: number,
): RenderCell[] {
  const layout = calculateRenderWall(wall, content, gap)
  return cells.flatMap((cell) => {
    const rect = layout.cellRects[cell.index]
    if (rect === undefined) return []
    return [
      {
        index: cell.index,
        cardFile: cell.traveler.card,
        cardSourceFile: cell.traveler.cardSource ?? null,
        cardCrop: cell.traveler.cardCrop ?? null,
        rect,
      },
    ]
  })
}

function buildOpening(
  opening: TimelineOpeningModel,
  frame: CompositionRenderPlan['frame'],
  gap: number,
): RenderOpening {
  const layout = calculateRenderWall(opening, frame.content, gap)
  return {
    start: 0,
    duration: opening.duration,
    entrance: opening.entrance,
    cellStarts: [...opening.cellStarts],
    wallRect: layout.wallRect,
    cells: renderCells(opening.cells, opening, frame.content, gap),
  }
}

function buildBatch(batch: TimelineSectionModel['batches'][number]): RenderBatch {
  return {
    clipAssetId: batch.clipAssetId,
    voiceAssetId: batch.voiceAssetId,
    start: batch.start,
    duration: batch.duration,
    clipDuration: batch.clipDuration,
    voiceDuration: batch.voiceDuration,
    cellIndices: [...batch.cellIndices],
  }
}

function buildSection(
  section: TimelineSectionModel,
  start: number,
  frame: CompositionRenderPlan['frame'],
  gap: number,
): RenderSection {
  const layout = calculateRenderWall(section, frame.content, gap)
  return {
    element: section.element,
    start,
    end: start + section.duration,
    duration: section.duration,
    introAssetId: section.introAssetId,
    introDuration: section.introDuration,
    wallRect: layout.wallRect,
    cells: renderCells(section.cells, section, frame.content, gap),
    batches: section.batches.map(buildBatch),
  }
}

function sectionStartOf(timeline: TimelineModel, target: TimelineSectionModel): number {
  let cursor = timeline.opening?.duration ?? 0
  for (const section of timeline.sections) {
    if (section === target) return cursor
    cursor += section.duration
  }
  return cursor
}

function normalizePlan(
  timeline: TimelineModel,
  document: ProjectDocument,
  media: TimelineMediaIndex,
  frameSize: OutputFrameSize | undefined,
): MobileNormalizeResult {
  let video
  try {
    video = resolveExportVideo(
      timeline,
      {
        ...document.exportSettings,
        progressBarPlacement: document.content.progressBarPlacement,
      },
      frameSize,
    )
  } catch {
    return { plan: null, error: '无法开始导出，请检查导出设置。' }
  }
  let bitrate: number
  try {
    bitrate = calculateVideoBitrate(
      { width: video.width, height: video.height, fps: video.fps },
      document.exportSettings.bitratePreset,
    )
  } catch {
    return { plan: null, error: '无法开始导出，请检查视频码率。' }
  }

  const frame = progressFrameForOutput(video)
  const opening =
    timeline.opening === null ? null : buildOpening(timeline.opening, frame, timeline.gap)
  const sections = timeline.sections.map((section) =>
    buildSection(section, sectionStartOf(timeline, section), frame, timeline.gap),
  )
  const progressSegments: RenderProgressSegment[] = []
  let progressCursor = 0
  for (const segment of calculateProgressSegments(timeline)) {
    progressSegments.push({
      element: segment.element,
      start: progressCursor,
      end: segment.end,
    })
    progressCursor = segment.end
  }
  const bgmPlan = calculateBgmPlan(
    timeline,
    media.bgm,
    document.content.bgm === null
      ? null
      : { fileName: document.content.bgm, gainDb: document.content.bgmGainDb },
  )
  if (document.content.bgm !== null && bgmPlan === null) {
    return {
      plan: null,
      error: `背景音乐「${document.content.bgm}」暂时无法使用，请重新检查素材包或更换背景音乐。`,
    }
  }
  const bgm: RenderBgm | null = bgmPlan === null ? null : { ...bgmPlan }
  return {
    error: '',
    plan: {
      planVersion: 1,
      width: video.width,
      height: video.height,
      fps: video.fps,
      videoBitrate: bitrate,
      h264Codec: video.codec,
      totalDuration: timeline.totalDuration,
      gap: timeline.gap,
      progressBarPlacement: video.progressBarPlacement,
      frame: { content: frame.content, band: frame.band },
      progressSegments,
      opening,
      sections,
      bgm,
    },
  }
}

function buildMobileProject(
  document: ProjectDocument,
  view: LibraryView | null,
  frameSize?: OutputFrameSize,
): PlatformResult<MobileProjectBuild> {
  if (view === null || view.access.state !== 'granted') {
    return fail('NOT_AUTHORIZED', '请先选择素材包。')
  }
  const content = normalizeLegacyProjectPicks(document.content, view)
  const media = buildMobileMediaIndex(view, document.content.bgm)
  const issues = validateProjectForExport(content, media)
  if (!issues.ok) {
    const first = issues.issues[0]
    return fail('INVALID_INPUT', first?.message ?? '请先完善项目再导出。', 'precheck')
  }
  let timeline: TimelineModel
  try {
    timeline = buildTimeline(content, media, {
      cellWidth: 320,
      cellHeight: 180,
      gap: content.gap,
    })
  } catch {
    return fail('INVALID_INPUT', '暂时无法生成成片，请检查已选角色素材。', 'timeline')
  }
  const normalized = normalizePlan(timeline, document, media, frameSize)
  if (normalized.plan === null) return fail('INVALID_INPUT', normalized.error, 'exportspec')
  return ok({ plan: normalized.plan, timeline })
}

/** 返回当前项目的完整导出预检结果，供编辑、首页与导出页共同使用。 */
export function inspectMobileProject(
  document: ProjectDocument,
  view: LibraryView | null,
): PlatformResult<ExportValidationIssue[]> {
  if (view === null || view.access.state !== 'granted') {
    return fail('NOT_AUTHORIZED', '请先选择素材包。')
  }
  const content = normalizeLegacyProjectPicks(document.content, view)
  const media = buildMobileMediaIndex(view, document.content.bgm)
  const validation = validateProjectForExport(content, media)
  return ok(validation.issues)
}

function toMobileEditorScene(
  plan: CompositionRenderPlan,
  timeline: TimelineModel,
  document: ProjectDocument,
): MobileEditorScene {
  const opening: MobileEditorSegment[] = []
  const intro: MobileEditorSegment[] = []
  const clip: MobileEditorSegment[] = []
  const voice: MobileEditorSegment[] = []
  const music: MobileEditorSegment[] = []

  if (timeline.opening !== null) {
    opening.push({
      id: 'video-opening',
      track: 'opening',
      kind: 'opening',
      start: 0,
      end: timeline.opening.duration,
      duration: timeline.opening.duration,
      title: '开场名片墙',
      subtitle: `${timeline.opening.columns}×${timeline.opening.rows} · ${timeline.opening.cells.length} 位旅行者`,
      element: null,
      character: null,
      sourceAssetId: null,
      sourceDuration: timeline.opening.duration,
      fadeOutSeconds: 0,
    })
  }

  let sectionCursor = timeline.opening?.duration ?? 0
  timeline.sections.forEach((section, sectionIndex) => {
    const sectionStart = sectionCursor
    if (section.introDuration > 0 && section.introAssetId !== null) {
      intro.push({
        id: `video-intro-${sectionIndex}-${section.element}`,
        track: 'intro',
        kind: 'intro',
        start: sectionStart,
        end: sectionStart + section.introDuration,
        duration: section.introDuration,
        title: `${section.element}元素转场`,
        subtitle: '元素动画 · 转场',
        element: section.element,
        character: null,
        sourceAssetId: section.introAssetId,
        sourceDuration: section.introDuration,
        fadeOutSeconds: 0,
      })
    }
    section.batches.forEach((batch, batchIndex) => {
      if (batch.duration > 0) {
        clip.push({
          id: `video-clip-${sectionIndex}-${batchIndex}-${batch.characterKey}`,
          track: 'clip',
          kind: 'clip',
          start: batch.start,
          end: batch.end,
          duration: batch.duration,
          title: batch.character,
          subtitle: `${section.element} · 角色片段`,
          element: section.element,
          character: batch.character,
          sourceAssetId: batch.clipAssetId,
          sourceDuration: batch.clipDuration,
          fadeOutSeconds: 0,
        })
      }
      if (batch.voiceAssetId !== null && batch.voiceDuration !== null && batch.voiceDuration > 0) {
        const voiceLength = Math.min(batch.voiceDuration, batch.duration)
        voice.push({
          id: `voice-${sectionIndex}-${batchIndex}-${batch.characterKey}`,
          track: 'voice',
          kind: 'voice',
          start: batch.start,
          end: batch.start + voiceLength,
          duration: voiceLength,
          title: batch.character,
          subtitle: `${section.element} · 角色语音`,
          element: section.element,
          character: batch.character,
          sourceAssetId: batch.voiceAssetId,
          sourceDuration: batch.voiceDuration,
          fadeOutSeconds: 0,
        })
      }
    })
    sectionCursor += section.duration
  })

  if (plan.bgm !== null) {
    const start = plan.bgm.start
    const duration = plan.bgm.duration
    music.push({
      id: 'music-bgm',
      track: 'music',
      kind: 'bgm',
      start,
      end: start + duration,
      duration,
      title: document.content.bgm ?? '背景音乐',
      subtitle: `全片循环 · 音量 ${plan.bgm.gainDb} dB`,
      element: null,
      character: null,
      sourceAssetId: plan.bgm.assetId,
      sourceDuration: plan.bgm.sourceDuration,
      fadeOutSeconds: plan.bgm.fadeOutSeconds,
    })
  }

  const byStart = (left: MobileEditorSegment, right: MobileEditorSegment): number =>
    left.start - right.start
  return {
    plan,
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    totalDuration: plan.totalDuration,
    bgmName: document.content.bgm,
    sectionCount: timeline.sections.length,
    travelerCount: timeline.opening?.cells.length ?? 0,
    tracks: {
      opening: opening.sort(byStart),
      intro: intro.sort(byStart),
      clip: clip.sort(byStart),
      voice: voice.sort(byStart),
      music: music.sort(byStart),
    },
  }
}

/** 预览与导出共用此纯计算入口，只读取中立素材视图，不接触平台媒体。 */
export function buildMobileExportPlan(
  document: ProjectDocument,
  view: LibraryView | null,
  frameSize?: OutputFrameSize,
): PlatformResult<CompositionRenderPlan> {
  const built = buildMobileProject(document, view, frameSize)
  if (!built.ok) return built
  return ok(built.value.plan)
}

export function buildMobileEditorScene(
  document: ProjectDocument,
  view: LibraryView | null,
): PlatformResult<MobileEditorScene> {
  const built = buildMobileProject(document, view)
  if (!built.ok) return built
  return ok(toMobileEditorScene(built.value.plan, built.value.timeline, document))
}

export function serializeMobileExportPlan(plan: CompositionRenderPlan): string {
  return JSON.stringify(plan)
}
