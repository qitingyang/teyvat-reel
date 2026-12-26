interface DrawableFrame {
  image: CanvasImageSource
  width: number
  height: number
}

export function toDrawableFrame(
  canvas: { canvas: HTMLCanvasElement | OffscreenCanvas } | null,
): DrawableFrame | null {
  if (canvas === null) return null
  return {
    image: canvas.canvas,
    width: canvas.canvas.width,
    height: canvas.canvas.height,
  }
}
