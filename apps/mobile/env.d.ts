declare const uni: {
  getStorageSync(key: string): unknown
  setStorageSync(key: string, value: unknown): void
  removeStorageSync(key: string): void
  getAppBaseInfo(): { appVersion: string; appTheme?: 'light' | 'dark' | 'auto' }
  getDeviceInfo(): { osTheme?: 'light' | 'dark' }
  setTabBarStyle(options: {
    color?: string
    selectedColor?: string
    backgroundColor?: string
    borderStyle?: 'black' | 'white'
    success?: () => void
    fail?: (error: { errMsg?: string }) => void
  }): void
  setNavigationBarColor(options: {
    frontColor: string
    backgroundColor: string
    success?: () => void
    fail?: (error: { errMsg?: string }) => void
  }): void
  setAppTheme(options: {
    theme: 'light' | 'dark' | 'auto'
    success?: () => void
    fail?: (error: { errMsg?: string }) => void
  }): void
  onAppThemeChange(callback: (result: { appTheme: 'light' | 'dark' }) => void): number
  navigateTo(options: { url: string }): void
  redirectTo(options: { url: string }): void
  switchTab(options: { url: string }): void
  navigateBack(options?: { delta?: number }): void
  showToast(options: { title: string; icon?: string; duration?: number }): void
  showModal(options: {
    title?: string
    content: string
    showCancel?: boolean
    confirmText?: string
    cancelText?: string
    success?: (result: { confirm: boolean; cancel: boolean }) => void
  }): void
}

declare module '*.uvue' {
  const component: unknown
  export default component
}

declare module 'vue' {
  export function reactive<T extends object>(target: T): T
}
