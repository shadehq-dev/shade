<script setup lang="ts">
/**
 * Uninstall (decision 0007): the only destructive step. A backup of the plugin's data is kept first (listed on
 * the Plugins page); then its data and settings are deleted. Confirmed by typing the plugin's name. Plugins that build
 * on it and are off (decision 0009; one that is on blocks the uninstall) are named: what they use of it goes too.
 */
const props = defineProps<{ name: string, title: string, builtOnBy?: string[] }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const confirmText = ref('')
const busy = ref(false)

async function uninstall() {
  busy.value = true
  try {
    await $fetch(`/api/plugins/catalog/${props.name}/uninstall`, { method: 'POST', body: { confirm: confirmText.value.trim() } })
    toast.add({ title: t('plugins.uninstall.done', { name: props.title }), color: 'success' })
    emit('done')
  } catch (cause) {
    toast.add({ title: t('plugins.uninstall.failed'), description: apiErrorMessage(cause), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('plugins.uninstall.title', { name: title })">
    <template #body>
      <div class="flex flex-col gap-4 text-sm">
        <p class="text-muted">
          {{ t('plugins.uninstall.description') }}
        </p>
        <UAlert
          v-if="builtOnBy?.length"
          data-testid="plugin-uninstall-built-on-by"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          :title="t('plugins.uninstall.builtOnBy', { names: builtOnBy.join(', ') }, builtOnBy.length)"
        />
        <UFormField :label="t('plugins.turnOff.confirm', { name })" name="confirm">
          <UInput v-model="confirmText" autocomplete="off" class="w-full" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          :label="t('common.actions.cancel')"
          @click="open = false"
        />
        <UButton
          color="error"
          :label="t('plugins.uninstall.confirm')"
          :loading="busy"
          :disabled="confirmText.trim() !== name"
          @click="uninstall"
        />
      </div>
    </template>
  </UModal>
</template>
