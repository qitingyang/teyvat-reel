interface EdgeAutoScrollInput {
  clientX: number
  contentLeft: number
  viewportRight: number
  edgeWidth: number
  maxStep: number
}

export function edgeAutoScrollStep({
  clientX,
  contentLeft,
  viewportRight,
  edgeWidth,
  maxStep,
}: EdgeAutoScrollInput): number {
  if (edgeWidth <= 0 || maxStep <= 0) return 0

  const leftBoundary = contentLeft + edgeWidth
  const rightBoundary = viewportRight - edgeWidth
  if (rightBoundary <= leftBoundary) return 0

  if (clientX < leftBoundary) {
    const strength = Math.min(1, (leftBoundary - clientX) / edgeWidth)
    return -Math.max(1, Math.round(strength * maxStep))
  }
  if (clientX > rightBoundary) {
    const strength = Math.min(1, (clientX - rightBoundary) / edgeWidth)
    return Math.max(1, Math.round(strength * maxStep))
  }
  return 0
}
