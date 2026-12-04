<script setup lang="ts">
/**
 * Removing an untrusted module (decision 0011): its code, its stored data and its settings are deleted. The stored
 * data can be downloaded first. Confirmed by typing the module's name (`TypedConfirmModal`).
 */
const props = defineProps<{ name: string, title: string }>()
defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()

async function remove(typed: string) {
  await $fetch(`/api/packages/untrusted/${props.name}/remove`, { method: 'POST', body: { confirm: typed } })
  toast.add({ title: t('packages.untrusted.removed', { name: props.title }), color: 'success' })
}
</script>

<template>
  <TypedConfirmModal
    :expected="name"
    :title="t('packages.untrusted.removeTitle', { name: title })"
    :description="t('packages.untrusted.removeDescription')"
    :field-label="t('packages.untrusted.confirmName', { name })"
    :confirm-label="t('packages.untrusted.remove')"
    :failed="t('packages.untrusted.removeFailed')"
    :run="remove"
    @close="$emit('close')"
    @done="$emit('done')"
  >
    <UButton
      :to="`/api/packages/untrusted/${name}/export`"
      external
      download
      color="neutral"
      variant="outline"
      size="sm"
      icon="i-lucide-download"
      class="self-start"
      :label="t('packages.untrusted.exportData')"
    />
  </TypedConfirmModal>
</template>
