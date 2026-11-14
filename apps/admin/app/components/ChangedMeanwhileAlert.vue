<script setup lang="ts">
/*
 * "Someone else changed this meanwhile" (the concurrency pass, 13 November 2026): shown by a screen whose save was
 * refused because what it was based on changed since it was loaded (`common.errors.changedMeanwhile`, see
 * `isChangedMeanwhile`). Nothing was saved, so the other change is not lost; Reload loads what is there now. The same
 * warning the entry editor's and the website plugin's styles give. The entry editor also shows it, with a `title` and
 * `description` of its own, as soon as another team member saves the entry it has open (decision 0010 point 24).
 */
defineProps<{ testId?: string, title?: string, description?: string }>()
const emit = defineEmits<{ reload: [] }>()
const { t } = useI18n()
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    role="alert"
    :title="title ?? t('common.changedMeanwhile.title')"
    :description="description ?? t('common.changedMeanwhile.description')"
    :actions="[{ label: t('common.changedMeanwhile.reload'), color: 'warning', variant: 'solid', onClick: () => emit('reload') }]"
    :data-testid="testId ?? 'changed-meanwhile'"
  />
</template>
