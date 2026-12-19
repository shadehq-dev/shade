<script setup lang="ts">
/**
 * A panel beside a form's editor: it reads the entry it is given (read-only: changing it here changes nothing) and
 * changes the entry through the API, as the editor, then asks the editor to load it again.
 */
const props = defineProps<{ collection: string, entry: { id: string, data: Record<string, unknown>, meta: { latestVersionId?: string | null } } }>()
const emit = defineEmits<{ changed: [] }>()
const { t } = useI18n()
const title = computed(() => String(props.entry.data.title ?? ''))

function tryChange() {
  // The entry is read-only: this write is refused (Vue warns in development) and the entry stays as it is.
  (props.entry.data as Record<string, unknown>).title = 'Changed in the panel'
}

async function rename() {
  await $fetch(`/api/collections/${props.collection}/${props.entry.id}`, {
    method: 'PUT',
    body: { data: { ...props.entry.data, title: `${title.value} (renamed)` }, baseVersionId: props.entry.meta.latestVersionId ?? null }
  })
  emit('changed')
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <p class="text-sm" data-testid="slot-probe-facts">
      {{ t('slotProbe.facts', { count: title.length }) }}
    </p>
    <div class="flex flex-wrap gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="sm"
        :label="t('slotProbe.tryChange')"
        @click="tryChange"
      />
      <UButton size="sm" :label="t('slotProbe.rename')" @click="rename" />
    </div>
  </div>
</template>
