<script setup lang="ts">
/** `Timeline`: an order's story with tones, an entry by someone, one without a time, and the empty state. */
const { t } = useI18n()
const items = computed(() => [
  { key: 'placed', title: t('gallery.patterns.timeline.placed'), at: '2026-11-12T13:03:00Z', by: 'Ann Voorbeeld' },
  { key: 'paid', title: t('gallery.patterns.timeline.paid'), at: '2026-11-12T13:04:12Z', by: 'Mollie', tone: 'success' as const },
  { key: 'invoice', title: t('gallery.patterns.timeline.invoice'), at: '2026-11-12T13:04:13Z', detail: t('gallery.patterns.timeline.invoiceDetail') },
  { key: 'shipped', title: t('gallery.patterns.timeline.shipped'), detail: 'PostNL · 3SABCD1234567', tone: 'info' as const }
])
</script>

<template>
  <div class="grid gap-6 lg:grid-cols-2">
    <Timeline :items="items" />
    <Timeline :items="[]" :empty="t('gallery.patterns.timeline.empty')" />
  </div>
</template>
