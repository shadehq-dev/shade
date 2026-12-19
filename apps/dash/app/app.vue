<script setup lang="ts">
import * as uiLocales from '@nuxt/ui/locale'

const colorMode = useColorMode()
const { locale } = useI18n()
// Nuxt UI's own texts (close buttons, pagination, empty states) follow the admin language.
const uiLocale = computed(() => locale.value === 'nl' ? uiLocales.nl : uiLocales.en_gb)

// The browser's own bar takes the page's background (shade-theme.css: --ui-bg).
const color = computed(() => colorMode.value === 'dark' ? '#0a0a0a' : '#ffffff')

useHead({
  meta: [
    { charset: 'utf-8' },
    { name: 'viewport', content: 'width=device-width, initial-scale=1' },
    { key: 'theme-color', name: 'theme-color', content: color }
  ],
  link: [
    { rel: 'icon', href: '/favicon.ico' }
  ],
  htmlAttrs: {
    lang: computed(() => locale.value)
  },
  titleTemplate: title => title ? `${title} · SHADE` : 'SHADE'
})
</script>

<template>
  <UApp :locale="uiLocale">
    <!-- Quiet: the theme's own colour, thin, and only when a page takes a while to open. -->
    <NuxtLoadingIndicator color="var(--ui-primary)" :height="2" :throttle="400" />

    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </UApp>
</template>
