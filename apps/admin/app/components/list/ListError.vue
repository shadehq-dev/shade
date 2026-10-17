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
  <!-- role="alert": screen readers say it when it appears (Nuxt UI's alert has no role of its own). -->
  <UAlert
    role="alert"
    color="error"
    variant="subtle"
    icon="i-lucide-circle-alert"
    :title="t('common.list.loadFailed')"
    :description="apiErrorMessage(props.error)"
    :actions="[{ label: t('common.actions.retry'), color: 'error', variant: 'outline', onClick: () => emit('retry') }]"
  />
</template>
