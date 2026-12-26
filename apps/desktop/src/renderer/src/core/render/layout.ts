import { canvasSize, type CompositionOptions } from '@shared/domain/composition'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Layout {
  cells: Rect[]
  canvas: Rect
}

export function computeLayout(columns: number, rows: number, options: CompositionOptions): Layout {
  const size = canvasSize(columns, rows, options)
  const canvas: Rect = { x: 0, y: 0, width: size.width, height: size.height }
  const cells: Rect[] = []

  const capacity = columns * rows

  for (let index = 0; index < capacity; index += 1) {
    const column = index % columns
    const row = Math.floor(index / columns)
    const x = column * (options.cellWidth + options.gap)
    const y = row * (options.cellHeight + options.gap)
    cells.push({ x, y, width: options.cellWidth, height: options.cellHeight })
  }

  return { cells, canvas }
}
