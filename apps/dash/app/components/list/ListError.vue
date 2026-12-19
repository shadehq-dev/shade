<script setup lang="ts">
/**
 * Shown instead of a list that could not be loaded (frontend plan step 4): a failed request is not an empty list.
 * `error` is `useFetch`'s; `retry` asks again (`refresh`).
 */
const props = defineProps<{ error: unknown }>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n()
</script>

<template>
  <!-- role="alert": screen readers say it when it appears (Nuxt UI's alert has no role of its own). The retry button is
       neutral: red text on the subtle red background is below 4.5:1 (WCAG AA; app.config.ts does the same for the text). -->
  <UAlert
    role="alert"
    color="error"
    variant="subtle"
    icon="i-lucide-circle-alert"
    :title="t('common.list.loadFailed')"
    :description="apiErrorMessage(props.error)"
    :actions="[{ label: t('common.actions.retry'), color: 'neutral', variant: 'outline', onClick: () => emit('retry') }]"
  />
</template>
