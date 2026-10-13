<script setup lang="ts">
/**
 * Confirming a new email address (decision 17): the link from the email change, opened from the new inbox. Public:
 * the token is the proof. After confirming, the editor signs in with the new address.
 */
definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.confirmEmail.title') })

const token = String(useRoute().query.token ?? '')
const state = ref<'busy' | 'done' | 'invalid' | 'failed'>('busy')
const email = ref('')
const message = ref('')

onMounted(async () => {
  try {
    email.value = (await $fetch<{ email: string }>('/api/auth/confirm-email', { method: 'POST', body: { token } })).email
    state.value = 'done'
  } catch (error) {
    if (apiFormErrors(error).some(issue => issue.name === 'token')) state.value = 'invalid'
    else {
      state.value = 'failed'
      message.value = apiErrorMessage(error)
    }
  }
})
</script>

<template>
  <div class="flex min-h-svh items-center justify-center p-4">
    <UPageCard class="w-full max-w-sm" variant="subtle">
      <div class="mb-6 flex flex-col items-center gap-2 text-center">
        <UIcon name="i-lucide-mail-check" class="size-8 text-primary" />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('users.confirmEmail.title') }}
        </h1>
      </div>
      <p v-if="state === 'busy'" class="text-sm text-muted">
        {{ t('users.confirmEmail.busy') }}
      </p>
      <div v-else-if="state === 'done'" class="flex flex-col gap-4">
        <p role="status" class="text-sm">
          {{ t('users.confirmEmail.done', { email }) }}
        </p>
        <UButton to="/" :label="t('users.confirmEmail.toAdmin')" block />
      </div>
      <UAlert
        v-else
        color="error"
        variant="subtle"
        :description="state === 'invalid' ? t('users.confirmEmail.invalid') : message"
      />
    </UPageCard>
  </div>
</template>
