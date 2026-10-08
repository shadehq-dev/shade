<script setup lang="ts">
/** Yes/no question, opened through `useConfirm()`. Emits `close` with the answer. */
defineProps<{
  title: string
  description?: string
  confirmLabel?: string
  /** Red confirm button for destructive actions. */
  danger?: boolean
}>()
const emit = defineEmits<{ close: [confirmed: boolean] }>()
</script>

<template>
  <UModal
    :title="title"
    :description="description"
    :close="false"
    :dismissible="true"
    @update:open="(open: boolean) => !open && emit('close', false)"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton :color="danger ? 'error' : 'primary'" :label="confirmLabel ?? 'Confirm'" @click="emit('close', true)" />
      </div>
    </template>
  </UModal>
</template>
