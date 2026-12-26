import { ref } from 'vue'
import type { LibraryFolderResult } from '@shared/api'
import type { LibrarySnapshot } from '@shared/domain/library'
import { api } from '@renderer/platform/api'
import { errorMessage } from '../errors'

export function useLibrary() {
  const library = ref<LibrarySnapshot | null>(null)
  const error = ref<string | null>(null)

  function applySnapshot(snapshot: LibrarySnapshot): void {
    library.value = snapshot
    error.value = null
  }

  async function refresh(): Promise<LibrarySnapshot | null> {
    try {
      const snapshot = await api.library.scan()
      applySnapshot(snapshot)
      return snapshot
    } catch (cause) {
      library.value = null
      error.value = errorMessage(cause)
      return null
    }
  }

  async function refreshForDialog(): Promise<LibrarySnapshot | null> {
    try {
      const snapshot = await api.library.scan()
      applySnapshot(snapshot)
      return snapshot
    } catch (cause) {
      error.value = errorMessage(cause)
      return null
    }
  }

  async function selectFolder(): Promise<LibraryFolderResult | null> {
    try {
      const result = await api.library.selectFolder()
      if (result === null) return null
      applySnapshot(result.library)
      return result
    } catch (cause) {
      error.value = errorMessage(cause)
      return null
    }
  }

  return { library, error, applySnapshot, refresh, refreshForDialog, selectFolder }
}
