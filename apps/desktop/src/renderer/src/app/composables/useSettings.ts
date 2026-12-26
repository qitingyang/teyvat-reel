import { computed, ref } from 'vue'
import type { SettingsSnapshot } from '@shared/domain/settings'
import { api } from '@renderer/platform/api'
import { applyTheme } from '../theme'

export function useSettings() {
  const open = ref(false)
  const snapshot = ref<SettingsSnapshot | null>(null)
  const error = computed(() => snapshot.value?.settingsError ?? null)

  async function load(): Promise<SettingsSnapshot> {
    const next = await api.settings.get()
    snapshot.value = next
    applyTheme(next.theme)
    return next
  }

  async function openDialog(): Promise<void> {
    snapshot.value = await api.settings.get()
    open.value = true
  }

  function closeDialog(): void {
    open.value = false
  }

  function applySnapshot(next: SettingsSnapshot): void {
    snapshot.value = next
    open.value = false
    applyTheme(next.theme)
  }

  return { open, snapshot, error, load, openDialog, closeDialog, applySnapshot }
}
