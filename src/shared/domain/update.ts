export type UpdateMode = 'development' | 'installed' | 'portable'

export const UPDATE_SOURCES = ['cnb', 'github'] as const
export type UpdateSource = (typeof UPDATE_SOURCES)[number]

export type UpdatePhase =
  'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'downloaded' | 'error'

export type UpdateAction = 'check' | 'download'

export interface UpdateState {
  mode: UpdateMode
  phase: UpdatePhase
  currentVersion: string
  availableVersion: string | null
  releaseNotes: string | null
  percent: number | null
  transferredBytes: number | null
  totalBytes: number | null
  bytesPerSecond: number | null
  source: UpdateSource | null
  statusMessage: string | null
  errorMessage: string | null
  errorAction: UpdateAction | null
}
