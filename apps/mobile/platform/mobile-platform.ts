import { MobileExportPlatform } from './mobile-export'
import { MobileLibraryPlatform } from './mobile-library'
import { MobileProjectStorage } from './mobile-project-storage'
import { AndroidMobilePreviewPlatform, type MobilePreviewPlatform } from './mobile-preview'

type MobilePlatform = {
  library: MobileLibraryPlatform
  projects: MobileProjectStorage
  export: MobileExportPlatform
  preview: MobilePreviewPlatform
}

let platform: MobilePlatform | null = null

export function getMobilePlatform(): MobilePlatform {
  if (platform !== null) return platform
  const library = new MobileLibraryPlatform()
  platform = {
    library,
    projects: new MobileProjectStorage(),
    export: new MobileExportPlatform(library),
    preview: new AndroidMobilePreviewPlatform(),
  }
  return platform
}
