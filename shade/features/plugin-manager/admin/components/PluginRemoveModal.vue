<script setup lang="ts">
/**
 * Removing an uploaded plugin (decision 0034): its code, its stored data and its settings are deleted. The stored
 * data can be downloaded first. Confirmed by typing the plugin's name.
 */
const props = defineProps<{ name: string, title: string }>()
const emit = defineEmits<{ close: [], done: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const confirmText = ref('')
const busy = ref(false)

async function remove() {
  busy.value = true
  try {
    await $fetch(`/api/plugin-catalog/uploads/${props.name}/remove`, { method: 'POST', body: { confirmName: confirmText.value.trim() } })
    toast.add({ title: t('plugins.uploads.removed', { name: props.title }), color: 'success' })
    emit('done')
  } catch (error) {
    toast.add({ title: t('plugins.uploads.removeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('plugins.uploads.removeTitle', { name: title })">
    <template #body>
      <div class="flex flex-col gap-4 text-sm">
        <p class="text-muted">
          {{ t('plugins.uploads.removeDescription') }}
        </p>
        <UButton
          :to="`/api/plugin-catalog/uploads/${name}/export`"
          external
          download
          color="neutral"
          variant="outline"
          size="sm"
          icon="i-lucide-download"
          class="self-start"
          :label="t('plugins.uploads.exportData')"
        />
        <UFormField :label="t('plugins.uploads.confirmName', { name })" name="confirmName">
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
          :label="t('plugins.uploads.remove')"
          :loading="busy"
          :disabled="confirmText.trim() !== name"
          @click="remove"
        />
      </div>
    </template>
  </UModal>
</template>
