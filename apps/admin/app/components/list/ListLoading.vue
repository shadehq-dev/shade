<script setup lang="ts">
/** A list or panel that is loading (frontend plan step 4): a spinner that says so, for screen readers too. */
const { t } = useI18n()
</script>

<template>
  <div role="status" class="flex items-center justify-center gap-2 py-8 text-sm text-muted">
    <UIcon name="i-lucide-loader-circle" class="size-5 animate-spin" />
    <span>{{ t('common.loading') }}</span>
  </div>
</template>
