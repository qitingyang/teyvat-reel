export function readStoredValue<T>(key: string): T | null {
  try {
    const raw = uni.getStorageSync(key)
    if (raw === null || raw === undefined || raw === '') return null
    if (typeof raw === 'string') return JSON.parse(raw) as T
    return raw as T
  } catch {
    return null
  }
}

export function writeStoredValue(key: string, value: unknown): void {
  uni.setStorageSync(key, JSON.stringify(value))
}

export function removeStoredValue(key: string): void {
  uni.removeStorageSync(key)
}
