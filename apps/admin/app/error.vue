<script setup lang="ts">
import type { NuxtError } from '#app'

defineProps<{
  error: NuxtError
}>()

const { t, locale } = useI18n()

useSeoMeta({
  title: () => t('app.error.title'),
  description: () => t('app.error.description')
})

useHead({
  htmlAttrs: {
    lang: computed(() => locale.value)
  }
})
</script>

<template>
  <UApp>
    <UError :error="error" />
  </UApp>
</template>
