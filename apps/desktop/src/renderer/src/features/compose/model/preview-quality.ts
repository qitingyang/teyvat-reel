export const PREVIEW_QUALITY_SCALES = [1, 1.5, 2] as const
export type PreviewQualityScale = (typeof PREVIEW_QUALITY_SCALES)[number]

export const MAX_PREVIEW_PIXELS = 12_000_000
export const MAX_PREVIEW_EDGE = 8192

interface PreviewSize {
  width: number
  height: number
}

export function effectivePreviewScale(width: number, height: number, requested: number): number {
  if (width <= 0 || height <= 0 || requested <= 0) return 1
  const pixelScale = Math.sqrt(MAX_PREVIEW_PIXELS / (width * height))
  const edgeScale = Math.min(MAX_PREVIEW_EDGE / width, MAX_PREVIEW_EDGE / height)
  return Math.max(1, Math.min(requested, pixelScale, edgeScale))
}

export function previewRenderSize(width: number, height: number, scale: number): PreviewSize {
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}
