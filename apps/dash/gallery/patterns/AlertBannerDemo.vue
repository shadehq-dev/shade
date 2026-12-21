<script setup lang="ts">
/** `AlertBanner`: each tone (info, success, warning, error), with and without a title, and a dismissible one. */
const { t } = useI18n()
const dismissed = ref(false)
</script>

<template>
  <div class="flex flex-col gap-3">
    <AlertBanner
      v-for="tone in ['info', 'success', 'warning', 'error'] as const"
      :key="tone"
      :tone="tone"
      :title="t(`gallery.patterns.alertBanner.${tone}Title`)"
      :description="t(`gallery.patterns.alertBanner.${tone}Description`)"
    />
    <AlertBanner
      v-if="!dismissed"
      tone="info"
      :description="t('gallery.patterns.alertBanner.dismissible')"
      dismissible
      @close="dismissed = true"
    />
    <UButton
      v-else
      :label="t('gallery.patterns.alertBanner.showAgain')"
      color="neutral"
      variant="outline"
      size="sm"
      @click="dismissed = false"
    />
  </div>
</template>
