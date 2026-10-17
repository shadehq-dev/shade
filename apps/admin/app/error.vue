<script setup lang="ts">
import type { NuxtError } from '#app'
import * as uiLocales from '@nuxt/ui/locale'

defineProps<{
  error: NuxtError
}>()

const { t, locale } = useI18n()
// Nuxt UI's own texts (the error page's button) in the admin's language, as in app.vue.
const uiLocale = computed(() => locale.value === 'nl' ? uiLocales.nl : uiLocales.en_gb)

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
  <UApp :locale="uiLocale">
    <UError :error="error" />
  </UApp>
</template>
