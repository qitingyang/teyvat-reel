import { ref } from 'vue'

const openPickerId = ref<string | null>(null)

export function usePickerOpen(id: string) {
  return {
    isOpen: () => openPickerId.value === id,
    open: () => {
      openPickerId.value = id
    },
    close: () => {
      if (openPickerId.value === id) openPickerId.value = null
    },
  }
}
