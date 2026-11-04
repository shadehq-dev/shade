<script setup lang="ts">
/**
 * Removing an untrusted plugin (decision 0007): its code, its stored data and its settings are deleted. The stored
 * data can be downloaded first. Confirmed by typing the plugin's name (`TypedConfirmModal`).
 */
const props = defineProps<{ name: string, title: string }>()
defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()

async function remove(typed: string) {
  await $fetch(`/api/plugins/uploads/${props.name}/remove`, { method: 'POST', body: { confirmName: typed } })
  toast.add({ title: t('plugins.untrusted.removed', { name: props.title }), color: 'success' })
}
</script>

<template>
  <TypedConfirmModal
    :expected="name"
    :title="t('plugins.untrusted.removeTitle', { name: title })"
    :description="t('plugins.untrusted.removeDescription')"
    :field-label="t('plugins.untrusted.confirmName', { name })"
    :confirm-label="t('plugins.untrusted.remove')"
    :failed="t('plugins.untrusted.removeFailed')"
    :run="remove"
    @close="$emit('close')"
    @done="$emit('done')"
  >
    <UButton
      :to="`/api/plugins/uploads/${name}/export`"
      external
      download
      color="neutral"
      variant="outline"
      size="sm"
      icon="i-lucide-download"
      class="self-start"
      :label="t('plugins.untrusted.exportData')"
    />
  </TypedConfirmModal>
</template>
