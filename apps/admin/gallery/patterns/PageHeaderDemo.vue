<script setup lang="ts">
/** `PageHeader` with everything (title, lead, note, actions), without actions, and with a lead only. */
const { t } = useI18n()
const period = ref('30')
const periods = computed(() => ['7', '30', '90'].map(value => ({ value, label: t('gallery.patterns.pageHeader.days', { count: value }) })))
</script>

<template>
  <div class="flex flex-col gap-8">
    <PageHeader
      :title="t('gallery.patterns.pageHeader.name')"
      :lead="t('gallery.patterns.pageHeader.lead')"
      :note="t('gallery.patterns.pageHeader.note')"
      note-icon="i-lucide-shield-check"
    >
      <template #actions>
        <USelect
          v-model="period"
          :items="periods"
          value-key="value"
          :aria-label="t('gallery.patterns.pageHeader.period')"
          class="w-36"
        />
        <UButton
          icon="i-lucide-download"
          variant="outline"
          color="neutral"
          :label="t('gallery.patterns.pageHeader.export')"
        />
      </template>
    </PageHeader>
    <PageHeader :title="t('gallery.patterns.pageHeader.name')" :lead="t('gallery.patterns.pageHeader.lead')" />
    <PageHeader :lead="t('gallery.patterns.pageHeader.lead')" />
  </div>
</template>
