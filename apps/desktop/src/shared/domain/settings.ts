import { z } from 'zod'
import { UPDATE_SOURCES } from './update'

const THEME_MODES = ['dark', 'light', 'system'] as const
export type ThemeMode = (typeof THEME_MODES)[number]

function isAbsolutePath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || /^[\\/]/.test(value)
}

const nullablePath = z
  .string()
  .min(1, '请选择文件夹')
  .refine(isAbsolutePath, '请重新选择文件夹')
  .nullable()

export const settingsSchema = z
  .object({
    materialRoot: nullablePath,
    exportDir: nullablePath,
    projectDataRoot: nullablePath,
    theme: z.enum(THEME_MODES),
    updateSource: z.enum(UPDATE_SOURCES).default('cnb'),
  })
  .strict()

export type Settings = z.infer<typeof settingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  materialRoot: null,
  exportDir: null,
  projectDataRoot: null,
  theme: 'dark',
  updateSource: 'cnb',
}

export interface SettingsSnapshot extends Settings {
  effectiveProjectDataRoot: string
  settingsError: string | null
}
