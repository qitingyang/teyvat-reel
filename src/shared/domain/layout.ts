export const MIN_GAP = 0
export const MAX_GAP = 16
export const DEFAULT_GAP = 4

export interface GridLayout {
  columns: number
  rows: number
}

const LAYOUTS_BY_COUNT: Readonly<Record<number, readonly GridLayout[]>> = {
  1: [{ columns: 1, rows: 1 }],
  2: [{ columns: 1, rows: 2 }],
  3: [{ columns: 1, rows: 3 }],
  4: [{ columns: 2, rows: 2 }],
  5: [{ columns: 1, rows: 5 }],
  6: [{ columns: 2, rows: 3 }],
  8: [{ columns: 2, rows: 4 }],
  9: [{ columns: 3, rows: 3 }],
  10: [{ columns: 2, rows: 5 }],
  12: [
    { columns: 3, rows: 4 },
    { columns: 2, rows: 6 },
  ],
  15: [{ columns: 3, rows: 5 }],
  16: [{ columns: 4, rows: 4 }],
  18: [{ columns: 3, rows: 6 }],
  20: [{ columns: 4, rows: 5 }],
  21: [{ columns: 3, rows: 7 }],
  24: [
    { columns: 4, rows: 6 },
    { columns: 3, rows: 8 },
  ],
  25: [{ columns: 5, rows: 5 }],
  27: [{ columns: 3, rows: 9 }],
  28: [{ columns: 4, rows: 7 }],
  30: [{ columns: 5, rows: 6 }],
  32: [{ columns: 4, rows: 8 }],
  35: [{ columns: 5, rows: 7 }],
  36: [
    { columns: 6, rows: 6 },
    { columns: 4, rows: 9 },
  ],
  40: [
    { columns: 5, rows: 8 },
    { columns: 4, rows: 10 },
  ],
  42: [{ columns: 6, rows: 7 }],
  44: [{ columns: 4, rows: 11 }],
  45: [{ columns: 5, rows: 9 }],
  48: [
    { columns: 6, rows: 8 },
    { columns: 4, rows: 12 },
  ],
  49: [{ columns: 7, rows: 7 }],
  50: [{ columns: 5, rows: 10 }],
  54: [{ columns: 6, rows: 9 }],
  55: [{ columns: 5, rows: 11 }],
  56: [{ columns: 7, rows: 8 }],
  60: [
    { columns: 6, rows: 10 },
    { columns: 5, rows: 12 },
  ],
  63: [{ columns: 7, rows: 9 }],
  64: [{ columns: 8, rows: 8 }],
  65: [{ columns: 5, rows: 13 }],
  66: [{ columns: 6, rows: 11 }],
  70: [
    { columns: 7, rows: 10 },
    { columns: 5, rows: 14 },
  ],
  72: [
    { columns: 8, rows: 9 },
    { columns: 6, rows: 12 },
  ],
  75: [{ columns: 5, rows: 15 }],
  77: [{ columns: 7, rows: 11 }],
  78: [{ columns: 6, rows: 13 }],
  80: [{ columns: 8, rows: 10 }],
  81: [{ columns: 9, rows: 9 }],
  84: [
    { columns: 7, rows: 12 },
    { columns: 6, rows: 14 },
  ],
  88: [{ columns: 8, rows: 11 }],
  90: [
    { columns: 9, rows: 10 },
    { columns: 6, rows: 15 },
  ],
  91: [{ columns: 7, rows: 13 }],
  96: [
    { columns: 8, rows: 12 },
    { columns: 6, rows: 16 },
  ],
  98: [{ columns: 7, rows: 14 }],
  99: [{ columns: 9, rows: 11 }],
  100: [{ columns: 10, rows: 10 }],
}

export function layoutsFor(count: number): GridLayout[] {
  return (LAYOUTS_BY_COUNT[count] ?? []).map((layout) => ({ ...layout }))
}

export function defaultLayout(count: number): GridLayout | null {
  const first = LAYOUTS_BY_COUNT[count]?.[0]
  return first === undefined ? null : { ...first }
}

export const TRAVELER_COUNTS: readonly number[] = Object.keys(LAYOUTS_BY_COUNT)
  .map(Number)
  .sort((left, right) => left - right)

export function isTravelerCount(count: number): boolean {
  return TRAVELER_COUNTS.includes(count)
}

export function layoutCapacity(layout: GridLayout): number {
  return layout.columns * layout.rows
}

export function layoutLabel(layout: GridLayout): string {
  return `${layout.columns} × ${layout.rows}`
}

export function isLayoutAllowed(layout: GridLayout): boolean {
  return layoutsFor(layout.columns * layout.rows).some(
    (candidate) => candidate.columns === layout.columns && candidate.rows === layout.rows,
  )
}
