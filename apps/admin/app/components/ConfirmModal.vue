<script setup lang="ts">
/** Yes/no question, opened through `useConfirm()`. Emits `close` with the answer. */
defineProps<{
  title: string
  description?: string
  confirmLabel?: string
  /** What keeps things as they are; "Cancel" when not given. */
  cancelLabel?: string
  /** Red confirm button for destructive actions. */
  danger?: boolean
}>()
const emit = defineEmits<{ close: [confirmed: boolean] }>()
const { t } = useI18n()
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
          :label="cancelLabel ?? t('common.actions.cancel')"
          @click="emit('close', false)"
        />
        <UButton :color="danger ? 'error' : 'primary'" :label="confirmLabel ?? t('common.actions.confirm')" @click="emit('close', true)" />
      </div>
    </template>
  </UModal>
</template>
