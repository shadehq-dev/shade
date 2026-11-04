<script setup lang="ts">
/**
 * Uninstall (decision 0007): the only destructive step. A backup of the plugin's data is kept first (listed on
 * the Plugins page); then its data and settings are deleted. Confirmed by typing the plugin's name
 * (`TypedConfirmModal`). Plugins that build on it and are off (decision 0009; one that is on blocks the uninstall) are
 * named: what they use of it goes too.
 */
const props = defineProps<{ name: string, title: string, builtOnBy?: string[] }>()
defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()

async function uninstall(typed: string) {
  await $fetch(`/api/plugins/catalog/${props.name}/uninstall`, { method: 'POST', body: { confirm: typed } })
  toast.add({ title: t('plugins.uninstall.done', { name: props.title }), color: 'success' })
}
</script>

<template>
  <TypedConfirmModal
    :expected="name"
    :title="t('plugins.uninstall.title', { name: title })"
    :description="t('plugins.uninstall.description')"
    :field-label="t('plugins.turnOff.confirm', { name })"
    :confirm-label="t('plugins.uninstall.confirm')"
    :failed="t('plugins.uninstall.failed')"
    :run="uninstall"
    @close="$emit('close')"
    @done="$emit('done')"
  >
    <UAlert
      v-if="builtOnBy?.length"
      data-testid="plugin-uninstall-built-on-by"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="t('plugins.uninstall.builtOnBy', { names: builtOnBy.join(', ') }, builtOnBy.length)"
    />
  </TypedConfirmModal>
</template>
