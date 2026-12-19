<script setup lang="ts">
import type { ContactPanelItem } from '~/utils/patterns'

/** `ContactPanelList`: a contact's records with their states, the line for the rest, and the empty and loading states. */
const { t } = useI18n()
const items = computed<ContactPanelItem[]>(() => [
  { key: '1042', title: '1042', mono: true, detail: '12 November 2026', value: '€ 49,95', status: { label: t('gallery.patterns.statusBadge.paid'), tone: 'success' } },
  { key: '1031', title: '1031', mono: true, detail: '3 November 2026', value: '€ 129,50', status: { label: t('gallery.patterns.statusBadge.shipped'), tone: 'info' } },
  { key: '1007', title: '1007', mono: true, detail: '25 October 2026', value: '€ 19,99', status: { label: t('gallery.patterns.statusBadge.expired'), tone: 'neutral' } }
])
const panel = { to: '/gallery', open: t('gallery.patterns.contactPanelList.open'), empty: t('gallery.patterns.contactPanelList.empty') }
</script>

<template>
  <div class="grid gap-6 md:grid-cols-3">
    <ContactPanelList v-bind="panel" :items="items" :more="t('gallery.patterns.contactPanelList.more', 2)" />
    <ContactPanelList v-bind="panel" :items="[]" />
    <ContactPanelList v-bind="panel" :items="[]" pending />
  </div>
</template>
