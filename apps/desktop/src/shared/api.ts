import type { CharacterElement, LibrarySnapshot } from './domain/library'
import type { ExportSettings } from './domain/export-rules'
import type { CardImageExtension, Project, ProjectSummary } from './domain/project'
import type { Settings, SettingsSnapshot } from './domain/settings'
import type { UpdateState } from './domain/update'

export const API_CHANNELS = {
  licenses: {
    openNotices: 'licenses:open-notices',
  },
  settings: {
    get: 'settings:get',
    save: 'settings:save',
    pickFolder: 'settings:pick-folder',
  },
  library: {
    scan: 'library:scan',
    selectFolder: 'library:select-folder',
  },
  customLibrary: {
    create: 'custom-library:create',
    update: 'custom-library:update',
    replaceClip: 'custom-library:replace-clip',
    replaceVoice: 'custom-library:replace-voice',
    delete: 'custom-library:delete',
  },
  projects: {
    list: 'projects:list',
    create: 'projects:create',
    rename: 'projects:rename',
    delete: 'projects:delete',
    read: 'projects:read',
    write: 'projects:write',
    selectCard: 'projects:select-card',
    saveCroppedCard: 'projects:save-cropped-card',
    removeUnusedCard: 'projects:remove-unused-card',
    getExportSettings: 'projects:get-export-settings',
    saveExportSettings: 'projects:save-export-settings',
  },
  export: {
    begin: 'export:begin',
    append: 'export:append',
    end: 'export:end',
    cancel: 'export:cancel',
  },
  update: {
    getState: 'update:get-state',
    check: 'update:check',
    download: 'update:download',
    install: 'update:install',
    openReleasePage: 'update:open-release-page',
    changed: 'update:changed',
  },
} as const

export interface LibraryFolderResult {
  settings: SettingsSnapshot
  library: LibrarySnapshot
}

interface ExportChunk {
  data: Uint8Array
  position: number
}

export interface Api {
  licenses: {
    openNotices(): Promise<void>
  }
  settings: {
    get(): Promise<SettingsSnapshot>
    save(settings: Settings): Promise<SettingsSnapshot>
    pickFolder(): Promise<string | null>
  }
  library: {
    scan(): Promise<LibrarySnapshot>
    selectFolder(): Promise<LibraryFolderResult | null>
  }
  customLibrary: {
    create(name: string, element: CharacterElement): Promise<LibrarySnapshot | null>
    update(id: string, name: string, element: CharacterElement): Promise<LibrarySnapshot>
    replaceClip(id: string): Promise<LibrarySnapshot | null>
    replaceVoice(id: string): Promise<LibrarySnapshot | null>
    delete(id: string): Promise<LibrarySnapshot>
  }
  projects: {
    list(): Promise<ProjectSummary[]>
    create(name: string, count: number): Promise<ProjectSummary>
    rename(id: string, name: string): Promise<ProjectSummary>
    delete(id: string): Promise<void>
    read(id: string): Promise<Project>
    write(id: string, project: Project): Promise<Project>
    selectCard(id: string): Promise<string | null>
    saveCroppedCard(id: string, extension: CardImageExtension, data: Uint8Array): Promise<string>
    removeUnusedCard(id: string, fileName: string): Promise<void>
    getExportSettings(id: string): Promise<ExportSettings>
    saveExportSettings(id: string, settings: ExportSettings): Promise<ExportSettings>
  }
  export: {
    begin(): Promise<string | null>
    append(chunk: ExportChunk): Promise<void>
    end(): Promise<void>
    cancel(): Promise<void>
  }
  update: {
    getState(): Promise<UpdateState>
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    install(): Promise<void>
    openReleasePage(): Promise<void>
    onStateChange(listener: (state: UpdateState) => void): () => void
  }
}
