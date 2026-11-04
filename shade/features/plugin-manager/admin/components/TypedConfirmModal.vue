<script setup lang="ts">
/**
 * A destructive step confirmed by typing a name (review API 16): removing an untrusted plugin, uninstalling one. The
 * caller gives the texts and `run`, which does the step with what was typed and says it worked; a failure is shown
 * with the API's message. What only one step shows (a download, a warning) goes in the default slot.
 */
const props = defineProps<{
  /** What must be typed to confirm (the plugin's name). */
  expected: string
  title: string
  description: string
  fieldLabel: string
  confirmLabel: string
  /** The toast's title when `run` fails. */
  failed: string
  run: (typed: string) => Promise<void>
}>()
const emit = defineEmits<{ close: [], done: [] }>()

const open = ref(true)
watch(open, (value) => {
  if (!value) emit('close')
})

const { t } = useI18n()
const toast = useToast()
const typed = ref('')
const busy = ref(false)

async function confirm() {
  busy.value = true
  try {
    await props.run(typed.value.trim())
    emit('done')
  } catch (cause) {
    toast.add({ title: props.failed, description: apiErrorMessage(cause), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="title">
    <template #body>
      <div class="flex flex-col gap-4 text-sm">
        <p class="text-muted">
          {{ description }}
        </p>
        <slot />
        <UFormField :label="fieldLabel" name="confirm">
          <UInput v-model="typed" autocomplete="off" class="w-full" />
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
          :label="confirmLabel"
          :loading="busy"
          :disabled="typed.trim() !== expected"
          @click="confirm"
        />
      </div>
    </template>
  </UModal>
</template>
