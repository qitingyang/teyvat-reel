<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    labelledBy: string
    role?: 'dialog' | 'alertdialog'
    width?: number
  }>(),
  { role: 'dialog', width: 620 },
)

const emit = defineEmits<{ close: [] }>()
const dialogRef = ref<HTMLDialogElement | null>(null)

async function sync(open: boolean): Promise<void> {
  await nextTick()
  const dialog = dialogRef.value
  if (dialog === null) return
  if (open && !dialog.open) dialog.showModal()
  if (!open && dialog.open) dialog.close()
}

watch(() => props.open, sync)

onMounted(() => {
  if (props.open) void sync(true)
})

function onClick(event: MouseEvent): void {
  const dialog = dialogRef.value
  if (dialog === null || event.target !== dialog) return
  const rect = dialog.getBoundingClientRect()
  const outside =
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  if (outside) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <dialog
      ref="dialogRef"
      class="modal"
      :role="role"
      :aria-labelledby="labelledBy"
      :style="{ width: `min(${width}px, calc(100vw - 32px))` }"
      @click="onClick"
      @close="emit('close')"
    >
      <div class="panel">
        <slot />
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.modal {
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  margin: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-fg-1);
}

.modal::backdrop {
  background: var(--color-backdrop);
}

.panel {
  display: flex;
  max-height: calc(100vh - 32px);
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background-color: var(--color-bg-1);
  box-shadow: var(--shadow-overlay);
  overscroll-behavior: contain;
}
</style>
