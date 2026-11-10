<script setup lang="ts">
import type { NuxtError } from '#app'
import * as uiLocales from '@nuxt/ui/locale'

/**
 * The admin's error page: a page that is not found, not allowed or failed. Signed in, it stays inside the admin (the
 * sidebar, so every screen is still a click away) with what went wrong and a way back to the dashboard; signed out (a
 * link before signing in), it is the page alone.
 */
defineProps<{
  error: NuxtError
}>()

const { t, locale } = useI18n()
// Nuxt UI's own texts (the error page's button) in the admin's language, as in app.vue.
const uiLocale = computed(() => locale.value === 'nl' ? uiLocales.nl : uiLocales.en_gb)
const session = useSession()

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
    <NuxtLayout v-if="session.loggedIn.value" name="default">
      <UDashboardPanel id="error">
        <template #body>
          <UError
            :error="error"
            :clear="{ label: t('app.error.toDashboard') }"
            class="min-h-full"
            data-testid="admin-error"
          />
        </template>
      </UDashboardPanel>
    </NuxtLayout>
    <UError v-else :error="error" data-testid="admin-error" />
  </UApp>
</template>
