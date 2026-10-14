<script setup lang="ts">
/**
 * "Submit for review" (decision 0037), where a writer who may not publish would have *Publish*: saves pending changes
 * first (`save`), then submits the latest version with an optional note. Below 2xl it shows its icon, its name stays
 * for screen readers and the tooltip (the page editor's bar is narrow).
 */
const props = defineProps<{
  collection: string
  id: string
  /** Saves pending changes; resolves to false when that failed (nothing is submitted then). */
  save?: () => Promise<boolean>
}>()
const emit = defineEmits<{ submitted: [] }>()

const { t } = useI18n()
const toast = useToast()
const open = ref(false)
const note = ref('')
const busy = ref(false)

async function submit() {
  busy.value = true
  try {
    if (props.save && !(await props.save())) return
    await $fetch('/api/reviews', { method: 'POST', body: { collection: props.collection, id: props.id, ...(note.value.trim() ? { note: note.value.trim() } : {}) } })
    toast.add({ title: t('publishing.reviews.submitted'), color: 'success' })
    open.value = false
    note.value = ''
    await refreshNuxtData(`reviews:${props.collection}:${props.id}`)
    emit('submitted')
  } catch (error) {
    toast.add({ title: t('publishing.reviews.submitFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UTooltip :text="t('publishing.reviews.submit')">
    <UButton icon="i-lucide-send" data-testid="review-submit" @click="open = true">
      <span class="sr-only 2xl:not-sr-only">{{ t('publishing.reviews.submit') }}</span>
    </UButton>
  </UTooltip>
  <UModal v-model:open="open" :title="t('publishing.reviews.submitTitle')">
    <template #body>
      <div class="flex flex-col gap-3 text-sm">
        <p class="text-muted">
          {{ t('publishing.reviews.submitHelp') }}
        </p>
        <UFormField :label="t('publishing.reviews.note')" name="note">
          <UTextarea v-model="note" :rows="3" class="w-full" />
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
          icon="i-lucide-send"
          :label="t('publishing.reviews.submit')"
          :loading="busy"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>
