<script setup lang="ts">
/**
 * A modal the probe's page opens with `useOverlay().create(…)` (decision 0012): Nuxt UI mounts it at the admin's
 * root, outside the plugin's markup, so the host's `useOverlay` wraps it in the plugin's scope and its package's
 * stylesheet (`hidden md:block`) still applies to it. Its `open` comes from the overlay, through to the modal.
 */
const { t } = useI18n()
</script>

<template>
  <UModal :title="t('slotProbe.form.overlayTitle')">
    <template #body>
      <p class="hidden md:block" data-testid="slot-probe-overlay-wide">
        {{ t('slotProbe.form.overlayWide') }}
      </p>
    </template>
  </UModal>
</template>
