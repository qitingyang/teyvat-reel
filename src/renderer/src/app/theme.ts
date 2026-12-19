import type { ThemeMode } from '@shared/domain/settings'

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
let currentMode: ThemeMode = 'dark'

function resolvedMode(): 'dark' | 'light' {
  if (currentMode === 'system') return darkQuery.matches ? 'dark' : 'light'
  return currentMode
}

function render(): void {
  document.documentElement.dataset.theme = resolvedMode()
}

export function applyTheme(mode: ThemeMode): void {
  currentMode = mode
  render()
}

darkQuery.addEventListener('change', () => {
  if (currentMode === 'system') render()
})
