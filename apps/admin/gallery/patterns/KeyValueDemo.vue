<script setup lang="ts">
/** `KeyValue`: plain, mono and slotted values; the row without a value (Paid) is left out. */
const { t } = useI18n()
const items = computed(() => [
  { key: 'status', label: t('gallery.patterns.keyValue.status') },
  { key: 'placed', label: t('gallery.patterns.keyValue.placed'), value: '12 November 2026, 14:03' },
  { key: 'paid', label: t('gallery.patterns.keyValue.paid'), value: null },
  { key: 'payment', label: t('gallery.patterns.keyValue.payment'), value: 'tr_WDqYK6vllg', mono: true },
  { key: 'address', label: t('gallery.patterns.keyValue.address'), value: 'Voorbeeldstraat 1, 1011 AB Amsterdam, NL' }
])
</script>

<template>
  <div class="max-w-md">
    <KeyValue :items="items">
      <template #status>
        <StatusBadge tone="warning" :label="t('gallery.patterns.statusBadge.pending')" />
      </template>
    </KeyValue>
  </div>
</template>
