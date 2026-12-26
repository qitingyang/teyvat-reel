import { reactive } from 'vue'
import { readStoredValue, writeStoredValue } from '@/platform/uni-storage'

type MobileTheme = 'light' | 'dark'
type MobileThemeVars = Record<string, string>
type MobileThemeConfig = {
  light: MobileThemeVars
  dark: MobileThemeVars
}

export type MobileThemeMode = 'system' | MobileTheme

interface MobileThemeColors {
  readonly bg0: string
  readonly bg1: string
  readonly bg2: string
  readonly bg3: string
  readonly controlBgActive: string
  readonly borderSubtle: string
  readonly border: string
  readonly borderStrong: string
  readonly fg1: string
  readonly fg2: string
  readonly fg3: string
  readonly primary: string
  readonly primaryHover: string
  readonly onPrimary: string
  readonly ok: string
  readonly warn: string
  readonly err: string
  readonly errActive: string
  readonly errBg: string
  readonly errBgActive: string
  readonly errBorder: string
  readonly errBorderActive: string
  readonly elAnemo: string
  readonly elAnemoTint: string
  readonly elPyro: string
  readonly elPyroTint: string
  readonly elGeo: string
  readonly elGeoTint: string
  readonly elElectro: string
  readonly elElectroTint: string
  readonly elDendro: string
  readonly elDendroTint: string
  readonly elHydro: string
  readonly elHydroTint: string
  readonly elCryo: string
  readonly elCryoTint: string
  readonly elOtherTint: string
  readonly trackOpening: string
}

const LIGHT_COLORS: MobileThemeColors = {
  bg0: '#f3f4f6',
  bg1: '#ffffff',
  bg2: '#f0f2f4',
  bg3: '#e4e7eb',
  controlBgActive: '#dde3e9',
  borderSubtle: '#e2e5e9',
  border: '#c8cdd4',
  borderStrong: '#7d8691',
  fg1: '#1c1f23',
  fg2: '#4f5660',
  fg3: '#646d77',
  primary: '#20242a',
  primaryHover: '#111418',
  onPrimary: '#ffffff',
  ok: '#2c7a52',
  warn: '#8a5d18',
  err: '#c53a35',
  errActive: '#a92e2a',
  errBg: '#fae7e5',
  errBgActive: '#f6d7d4',
  errBorder: '#e4b5b1',
  errBorderActive: '#cf8f8a',
  elAnemo: '#0f7f5c',
  elAnemoTint: '#d7efe7',
  elPyro: '#c43f3b',
  elPyroTint: '#fadcd9',
  elGeo: '#7a6b00',
  elGeoTint: '#efe9c8',
  elElectro: '#a51cb8',
  elElectroTint: '#f3d9f7',
  elDendro: '#267a31',
  elDendroTint: '#d9efdc',
  elHydro: '#23718f',
  elHydroTint: '#d6e9f2',
  elCryo: '#2563d4',
  elCryoTint: '#d9e4fb',
  elOtherTint: '#e1e4e9',
  trackOpening: '#f2e7cc',
}

const DARK_COLORS: MobileThemeColors = {
  bg0: '#111315',
  bg1: '#17191c',
  bg2: '#1f2225',
  bg3: '#282c31',
  controlBgActive: '#30363c',
  borderSubtle: '#2b3035',
  border: '#3a4148',
  borderStrong: '#69717b',
  fg1: '#e6e8eb',
  fg2: '#b0b6bd',
  fg3: '#858d97',
  primary: '#e6e8eb',
  primaryHover: '#f3f4f6',
  onPrimary: '#111315',
  ok: '#57b783',
  warn: '#d7a650',
  err: '#ff7166',
  errActive: '#ff8d85',
  errBg: '#321d1c',
  errBgActive: '#432624',
  errBorder: '#56302e',
  errBorderActive: '#8a4a45',
  elAnemo: '#169e75',
  elAnemoTint: '#185744',
  elPyro: '#e3625f',
  elPyroTint: '#571918',
  elGeo: '#9c8c16',
  elGeoTint: '#574f18',
  elElectro: '#e23bf5',
  elElectroTint: '#501857',
  elDendro: '#3c9e48',
  elDendroTint: '#185720',
  elHydro: '#3895ba',
  elHydroTint: '#184557',
  elCryo: '#3d89fc',
  elCryoTint: '#183157',
  elOtherTint: '#353638',
  trackOpening: '#30291d',
}

const MEDIA_THEME_VARS: MobileThemeVars = {
  '--tr-media-bg': '#0a0c0e',
  '--tr-media-panel': 'rgba(17, 19, 21, 0.94)',
  '--tr-media-scrim': 'rgba(0, 0, 0, 0.72)',
  '--tr-media-overlay': 'rgba(17, 19, 21, 0.78)',
  '--tr-media-text': '#f2f4f6',
  '--tr-media-text-muted': 'rgba(242, 244, 246, 0.76)',
  '--tr-media-border': 'rgba(255, 255, 255, 0.16)',
}

const LIGHT_THEME_VARS: MobileThemeVars = {
  '--tr-bg-0': '#f3f4f6',
  '--tr-bg-1': '#ffffff',
  '--tr-bg-2': '#f0f2f4',
  '--tr-bg-3': '#e4e7eb',
  '--tr-control-bg': '#e9edf1',
  '--tr-control-bg-active': '#dde3e9',
  '--tr-control-border': '#d5dae1',
  '--tr-border-subtle': '#e2e5e9',
  '--tr-border': '#c8cdd4',
  '--tr-border-strong': '#7d8691',
  '--tr-fg-1': '#1c1f23',
  '--tr-fg-2': '#4f5660',
  '--tr-fg-3': '#646d77',
  '--tr-fg-disabled': '#9aa1aa',
  '--tr-primary': '#20242a',
  '--tr-on-primary': '#ffffff',
  '--tr-ok': '#2c7a52',
  '--tr-ok-bg': '#e7f3ec',
  '--tr-ok-bg-strong': '#d2e8da',
  '--tr-ok-border': '#b8d9c5',
  '--tr-warn': '#8a5d18',
  '--tr-warn-muted': '#76531a',
  '--tr-warn-bg': '#f8eedb',
  '--tr-warn-border': '#dec58f',
  '--tr-err': '#c53a35',
  '--tr-err-active': '#a92e2a',
  '--tr-err-bg': '#fae7e5',
  '--tr-err-border': '#e4b5b1',
  '--tr-timeline-bg': '#eef1f4',
  '--tr-timeline-header-bg': '#f7f8fa',
  '--tr-timeline-border': '#dde2e8',
  '--tr-track-opening-bg': '#f7efd9',
  '--tr-track-opening-border': '#e5d8b7',
  '--tr-track-intro-bg': '#e8f2f6',
  '--tr-track-intro-border': '#d0e0e8',
  '--tr-track-clip-bg': '#eef1f4',
  '--tr-track-clip-border': '#d7dde4',
  '--tr-track-voice-bg': '#eaf4ee',
  '--tr-track-music-bg': '#f8eedb',
  '--tr-track-segment-default': '#dfe4ea',
  '--tr-track-segment-opening': '#ead9b2',
  '--tr-track-segment-intro': '#d6e5ec',
  '--tr-track-segment-clip': '#dce2e8',
  '--tr-track-voice-soft': '#d7ece0',
  '--tr-track-voice-border': '#9bc8ad',
  '--tr-track-music-soft': '#f0dfbd',
  '--tr-track-music-border': '#d6b676',
  '--tr-track-badge-neutral-bg': '#e3e7ec',
  '--tr-track-badge-neutral-fg': '#4f5660',
  '--tr-track-intro-accent': '#23718f',
  '--tr-track-voice-accent': '#2c7a52',
  '--tr-track-music-accent': '#8a5d18',
  '--tr-wave-voice': 'rgba(44, 122, 82, 0.86)',
  '--tr-wave-music': 'rgba(138, 93, 24, 0.8)',
  '--tr-wave-baseline': 'rgba(32, 36, 42, 0.12)',
  '--tr-timeline-label': '#4f5660',
  '--tr-timeline-muted': '#646d77',
  '--tr-timeline-empty': '#9aa1aa',
  '--tr-timeline-segment-border': 'rgba(32, 36, 42, 0.14)',
  '--tr-clip-fallback-fg': '#1c1f23',
  '--tr-shadow-raised': '0 12rpx 32rpx rgba(15, 23, 42, 0.12)',
  '--tr-shadow-sheet': '0 -18rpx 48rpx rgba(15, 23, 42, 0.16)',
}

const DARK_THEME_VARS: MobileThemeVars = {
  '--tr-bg-0': '#111315',
  '--tr-bg-1': '#17191c',
  '--tr-bg-2': '#1f2225',
  '--tr-bg-3': '#282c31',
  '--tr-control-bg': '#24282d',
  '--tr-control-bg-active': '#30363c',
  '--tr-control-border': '#363c43',
  '--tr-border-subtle': '#2b3035',
  '--tr-border': '#3a4148',
  '--tr-border-strong': '#69717b',
  '--tr-fg-1': '#e6e8eb',
  '--tr-fg-2': '#b0b6bd',
  '--tr-fg-3': '#858d97',
  '--tr-fg-disabled': '#5d656e',
  '--tr-primary': '#e6e8eb',
  '--tr-on-primary': '#111315',
  '--tr-ok': '#57b783',
  '--tr-ok-bg': '#1d332a',
  '--tr-ok-bg-strong': '#263a31',
  '--tr-ok-border': '#355a49',
  '--tr-warn': '#d7a650',
  '--tr-warn-muted': '#c8ad73',
  '--tr-warn-bg': '#302819',
  '--tr-warn-border': '#5a482a',
  '--tr-err': '#ff7166',
  '--tr-err-active': '#ff8d85',
  '--tr-err-bg': '#321d1c',
  '--tr-err-border': '#56302e',
  '--tr-timeline-bg': '#14171a',
  '--tr-timeline-header-bg': '#15171a',
  '--tr-timeline-border': '#252a2f',
  '--tr-track-opening-bg': '#1e1d19',
  '--tr-track-opening-border': '#27251f',
  '--tr-track-intro-bg': '#1a1f24',
  '--tr-track-intro-border': '#242a30',
  '--tr-track-clip-bg': '#1c2024',
  '--tr-track-clip-border': '#24292e',
  '--tr-track-voice-bg': '#171d1d',
  '--tr-track-music-bg': '#1b1915',
  '--tr-track-segment-default': '#2a2e33',
  '--tr-track-segment-opening': '#29251e',
  '--tr-track-segment-intro': '#242a30',
  '--tr-track-segment-clip': '#252a2f',
  '--tr-track-voice-soft': 'rgba(35, 80, 64, 0.32)',
  '--tr-track-voice-border': 'rgba(87, 183, 131, 0.28)',
  '--tr-track-music-soft': 'rgba(82, 62, 27, 0.32)',
  '--tr-track-music-border': 'rgba(215, 166, 80, 0.25)',
  '--tr-track-badge-neutral-bg': 'rgba(126, 142, 165, 0.18)',
  '--tr-track-badge-neutral-fg': '#aab5c4',
  '--tr-track-intro-accent': '#66bda8',
  '--tr-track-voice-accent': '#57b783',
  '--tr-track-music-accent': '#d7a650',
  '--tr-wave-voice': 'rgba(87, 183, 131, 0.9)',
  '--tr-wave-music': 'rgba(215, 166, 80, 0.86)',
  '--tr-wave-baseline': 'rgba(242, 244, 246, 0.08)',
  '--tr-timeline-label': '#b4bcc6',
  '--tr-timeline-muted': '#858d97',
  '--tr-timeline-empty': '#4d555e',
  '--tr-timeline-segment-border': 'rgba(0, 0, 0, 0.3)',
  '--tr-clip-fallback-fg': 'rgba(242, 244, 246, 0.76)',
  '--tr-shadow-raised': '0 12rpx 32rpx rgba(0, 0, 0, 0.3)',
  '--tr-shadow-sheet': '0 -18rpx 48rpx rgba(0, 0, 0, 0.45)',
}

function buildThemeStyleText(vars: MobileThemeVars): string {
  let text = ''
  for (const key in vars) text += key + ':' + vars[key] + ';'
  for (const key in MEDIA_THEME_VARS) text += key + ':' + MEDIA_THEME_VARS[key] + ';'
  return text
}

function wotTheme(colors: MobileThemeColors): MobileThemeVars {
  return {
    filledOppo: colors.bg1,
    popupBg: colors.bg1,
    textMain: colors.fg1,
    textSecondary: colors.fg2,
    iconMain: colors.fg1,
    borderLight: colors.borderSubtle,
    borderMain: colors.border,
    borderStrong: colors.borderStrong,
    primary6: colors.primary,
    primary7: colors.primaryHover,
    dangerMain: colors.err,
    successMain: colors.ok,
    warningMain: colors.warn,
    buttonMainColor: colors.onPrimary,
    buttonPrimaryBg: colors.primary,
    buttonPrimaryBgActive: colors.primaryHover,
    buttonPrimaryColor: colors.onPrimary,
    buttonPrimaryColorActive: colors.onPrimary,
    buttonPrimarySoftBg: colors.bg3,
    buttonPrimarySoftBgActive: colors.controlBgActive,
    buttonInfoBg: colors.bg2,
    buttonInfoBgActive: colors.bg3,
    buttonInfoColor: colors.fg1,
    buttonInfoColorActive: colors.fg1,
    buttonInfoPlainBg: colors.bg2,
    buttonInfoPlainBgActive: colors.bg3,
    buttonInfoPlainBorder: colors.border,
    buttonInfoPlainBorderActive: colors.borderStrong,
    buttonDangerColor: colors.err,
    buttonDangerColorActive: colors.errActive,
    buttonDangerPlainBg: colors.errBg,
    buttonDangerPlainBgActive: colors.errBgActive,
    buttonDangerPlainBorder: colors.errBorder,
    buttonDangerPlainBorderActive: colors.errBorderActive,
    buttonDisabled: '0.4',
    buttonRadiusMain: '14px',
    buttonHeightSmall: '38px',
    buttonHeightMedium: '48px',
    buttonHeightLarge: '52px',
    buttonFontSizeSmall: '14px',
    buttonFontSizeMedium: '15px',
    buttonPaddingSmall: '16px',
    buttonPaddingMedium: '20px',
    actionSheetBg: colors.bg2,
    actionSheetActionBg: colors.bg2,
    actionSheetActionColor: colors.fg1,
    actionSheetActiveBg: colors.bg3,
    actionSheetCancelBg: colors.bg1,
    actionSheetCancelColor: colors.fg2,
    actionSheetTitleBg: colors.bg1,
    actionSheetTitleColor: colors.fg2,
    actionSheetDescriptionColor: colors.fg3,
    actionSheetGapBg: colors.bg0,
    actionSheetRadius: '22px',
  }
}

export const MOBILE_THEME_CONFIG: MobileThemeConfig = {
  light: wotTheme(LIGHT_COLORS),
  dark: wotTheme(DARK_COLORS),
}

const THEME_ROOT_CLASS = 'theme-root'
const PREVIEW_THEME_ROOT_CLASS = 'tr-theme-root'

type MobileThemeState = {
  mode: MobileThemeMode
  theme: MobileTheme
  colors: MobileThemeColors
  rootClass: string
  previewRootClass: string
  themeStyleText: string
}

export const mobileThemeState = reactive<MobileThemeState>({
  mode: 'system',
  theme: 'light',
  colors: LIGHT_COLORS,
  rootClass: THEME_ROOT_CLASS,
  previewRootClass: PREVIEW_THEME_ROOT_CLASS,
  themeStyleText: buildThemeStyleText(LIGHT_THEME_VARS),
})

const THEME_STORAGE_KEY = 'tr:appThemeMode'
let initialization: Promise<void> | null = null
let modeRevision = 0

function systemTheme(): MobileTheme {
  return uni.getDeviceInfo().osTheme === 'dark' ? 'dark' : 'light'
}

function applyResolvedTheme(theme: string): void {
  const resolved: MobileTheme = theme === 'dark' ? 'dark' : 'light'
  mobileThemeState.theme = resolved
  mobileThemeState.colors = resolved === 'dark' ? DARK_COLORS : LIGHT_COLORS
  mobileThemeState.themeStyleText = buildThemeStyleText(
    resolved === 'dark' ? DARK_THEME_VARS : LIGHT_THEME_VARS,
  )
}

function applyThemeMode(mode: MobileThemeMode): void {
  mobileThemeState.mode = mode
  applyResolvedTheme(mode === 'system' ? systemTheme() : mode)
}

export function syncMobileThemeChrome(): void {
  const colors = mobileThemeState.colors
  uni.setTabBarStyle({
    color: colors.fg3,
    selectedColor: colors.fg1,
    backgroundColor: colors.bg1,
    borderStyle: mobileThemeState.theme === 'dark' ? 'white' : 'black',
    fail: () => {},
  })
  uni.setNavigationBarColor({
    frontColor: mobileThemeState.theme === 'dark' ? '#ffffff' : '#000000',
    backgroundColor: colors.bg1,
    fail: () => {},
  })
}

function setNativeAppTheme(mode: MobileThemeMode): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      uni.setAppTheme({
        theme: mode === 'system' ? 'auto' : mode,
        success: () => resolve(true),
        fail: () => resolve(false),
      })
    } catch {
      resolve(false)
    }
  })
}

async function initializeTheme(): Promise<void> {
  uni.onAppThemeChange((result) => {
    if (mobileThemeState.mode === 'system') {
      applyResolvedTheme(result.appTheme)
      syncMobileThemeChrome()
    }
  })
  const stored = readStoredValue<string>(THEME_STORAGE_KEY)
  const mode: MobileThemeMode = stored === 'light' ? 'light' : stored === 'dark' ? 'dark' : 'system'
  applyThemeMode(mode)
  if (!(await setNativeAppTheme(mode))) applyThemeMode('system')
  syncMobileThemeChrome()
}

export function initializeMobileTheme(): Promise<void> {
  if (initialization === null) initialization = initializeTheme()
  return initialization
}

export async function setMobileThemeMode(mode: MobileThemeMode): Promise<boolean> {
  const revision = ++modeRevision
  const previous = mobileThemeState.mode
  applyThemeMode(mode)
  const applied = await setNativeAppTheme(mode)
  if (revision !== modeRevision) return applied
  if (!applied) {
    applyThemeMode(previous)
    return false
  }
  writeStoredValue(THEME_STORAGE_KEY, mode)
  syncMobileThemeChrome()
  return true
}
