export type UpdateMode = 'development' | 'installed' | 'portable'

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
  errorMessage: string | null
  errorAction: UpdateAction | null
}
