<script setup lang="ts">
/**
 * Uninstall (decision 0011): the only destructive step. A backup of the module's data is kept first (listed on
 * the Modules page); then its data and settings are deleted. Confirmed by typing the module's name
 * (`TypedConfirmModal`). Modules that build on it and are off (decision 0012; one that is on blocks the uninstall) are
 * named: what they use of it goes too.
 */
const props = defineProps<{ name: string, title: string, builtOnBy?: string[] }>()
defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()

async function uninstall(typed: string) {
  await $fetch(`/api/packages/catalog/${props.name}/uninstall`, { method: 'POST', body: { confirm: typed } })
  toast.add({ title: t('packages.uninstall.done', { name: props.title }), color: 'success' })
}
</script>

<template>
  <TypedConfirmModal
    :expected="name"
    :title="t('packages.uninstall.title', { name: title })"
    :description="t('packages.uninstall.description')"
    :field-label="t('packages.uninstall.typeName', { name })"
    :confirm-label="t('packages.uninstall.confirm')"
    :failed="t('packages.uninstall.failed')"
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
      :title="t('packages.uninstall.builtOnBy', { names: builtOnBy.join(', ') }, builtOnBy.length)"
    />
  </TypedConfirmModal>
</template>
