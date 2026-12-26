import type { CharacterElement } from '@shared/domain/library'

const ELEMENT_CLASS: Record<CharacterElement, string> = {
  风: 'el-anemo',
  火: 'el-pyro',
  岩: 'el-geo',
  雷: 'el-electro',
  草: 'el-dendro',
  水: 'el-hydro',
  冰: 'el-cryo',
  其他: 'el-other',
}

export function elementClass(element: CharacterElement): string {
  return ELEMENT_CLASS[element]
}
