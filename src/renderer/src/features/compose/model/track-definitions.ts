import type { TrackKind } from './track-items'

export interface TrackDefinition {
  kind: TrackKind
  badge: string
  name: string
  note: string
  pending: boolean
  height: number
}

interface TrackDefinitionOptions {
  hasAudio: boolean
  audioBusy: boolean
  audioError: string | null
  hasBgm: boolean
}

function audioTrackNote(options: TrackDefinitionOptions): string {
  if (options.audioBusy) return '准备中'
  if (options.audioError !== null) return '准备失败'
  return options.hasAudio ? '' : '待准备'
}

export function buildTrackDefinitions(options: TrackDefinitionOptions): TrackDefinition[] {
  return [
    { kind: 'opening', badge: 'V3', name: '开场', note: '', pending: false, height: 44 },
    { kind: 'intro', badge: 'V2', name: '转场', note: '', pending: false, height: 44 },
    { kind: 'batch', badge: 'V1', name: '角色', note: '', pending: false, height: 84 },
    {
      kind: 'audio',
      badge: 'A1',
      name: '语音',
      note: audioTrackNote(options),
      pending: !options.hasAudio,
      height: 64,
    },
    ...(options.hasBgm
      ? [
          {
            kind: 'bgm' as const,
            badge: 'A2',
            name: '音乐',
            note: '',
            pending: false,
            height: 48,
          },
        ]
      : []),
  ]
}
