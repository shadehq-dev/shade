<script setup lang="ts">
/*
 * "Someone else changed this meanwhile" (the concurrency pass, 13 November 2026): shown by a screen whose save was
 * refused because what it was based on changed since it was loaded (`common.errors.changedMeanwhile`, see
 * `isChangedMeanwhile`). Nothing was saved, so the other change is not lost; Reload loads what is there now. The same
 * warning the entry editor's and the website plugin's styles give.
 */
defineProps<{ testId?: string }>()
const emit = defineEmits<{ reload: [] }>()
const { t } = useI18n()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    role="alert"
    :title="t('common.changedMeanwhile.title')"
    :description="t('common.changedMeanwhile.description')"
    :actions="[{ label: t('common.changedMeanwhile.reload'), color: 'warning', variant: 'solid', onClick: () => emit('reload') }]"
    :data-testid="testId ?? 'changed-meanwhile'"
  />
</template>
