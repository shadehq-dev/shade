<script setup lang="ts">
/*
 * "Your session has ended" (review P3): the API answered that nobody is signed in, while the screen is open. The screen
 * and its draft stay as they are; signing in again in another tab brings the session back, and the next answer that
 * succeeds takes this notice away. Moving to another screen goes to the sign-in page (auth.global.ts), after the
 * unsaved-changes question.
 */
const { t } = useI18n()
const session = useSession()
const route = useRoute()
const signIn = computed(() => `/login?redirect=${encodeURIComponent(route.fullPath)}`)
</script>

<template>
  <UAlert
    v-if="session.ended.value"
    data-testid="session-ended-banner"
    role="alert"
    color="warning"
    variant="solid"
    icon="i-lucide-log-in"
    :title="t('app.session.endedTitle')"
    :description="t('app.session.endedDescription')"
    class="fixed bottom-4 right-4 z-50 max-w-md shadow-lg"
  >
    <template #actions>
      <UButton
        :label="t('app.session.signInAgain')"
        :to="signIn"
        target="_blank"
        icon="i-lucide-external-link"
        color="neutral"
        variant="solid"
        size="sm"
        data-testid="session-ended-sign-in"
      />
    </template>
  </UAlert>
</template>
