const INVALID_FILE_NAME_CHARACTERS = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export function isBareFileName(fileName: string): boolean {
  if (fileName === '' || fileName === '.' || fileName === '..') return false
  if (fileName.endsWith('.') || fileName.endsWith(' ')) return false
  for (let index = 0; index < fileName.length; index += 1) {
    if (fileName.charCodeAt(index) < 0x20) return false
    if (INVALID_FILE_NAME_CHARACTERS.has(fileName.charAt(index))) return false
  }
  const stem = fileName.split('.', 1)[0]?.trimEnd() ?? ''
  return !WINDOWS_RESERVED_STEM.test(stem)
}
