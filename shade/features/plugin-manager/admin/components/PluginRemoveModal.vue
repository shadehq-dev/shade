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
  await $fetch(`/api/plugins/untrusted/${props.name}/remove`, { method: 'POST', body: { confirm: typed } })
  toast.add({ title: t('pluginManager.untrusted.removed', { name: props.title }), color: 'success' })
}
</script>

<template>
  <TypedConfirmModal
    :expected="name"
    :title="t('pluginManager.untrusted.removeTitle', { name: title })"
    :description="t('pluginManager.untrusted.removeDescription')"
    :field-label="t('pluginManager.untrusted.confirmName', { name })"
    :confirm-label="t('pluginManager.untrusted.remove')"
    :failed="t('pluginManager.untrusted.removeFailed')"
    :run="remove"
    @close="$emit('close')"
    @done="$emit('done')"
  >
    <UButton
      :to="`/api/plugins/untrusted/${name}/export`"
      external
      download
      color="neutral"
      variant="outline"
      size="sm"
      icon="i-lucide-download"
      class="self-start"
      :label="t('pluginManager.untrusted.exportData')"
    />
  </TypedConfirmModal>
</template>
