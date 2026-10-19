<script setup lang="ts">
import { ForgotPasswordInput } from '../../shared/auth'

/**
 * "Forgot your password" (known issue 3.5): asks for the address and sends a link if an account has it. The answer
 * is the same either way, so the page never tells whether an account exists.
 */
definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.forgot.title') })

const state = reactive<Partial<ForgotPasswordInput>>({ email: undefined })
const sent = ref(false)
const loading = ref(false)
const errorMessage = ref<string>()

async function onSubmit() {
  loading.value = true
  errorMessage.value = undefined
  try {
    await $fetch('/api/auth/forgot-password', { method: 'POST', body: { email: state.email } })
    sent.value = true
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="flex min-h-svh items-center justify-center p-4">
    <UPageCard class="w-full max-w-sm" variant="subtle">
      <div class="mb-6 flex flex-col items-center gap-2 text-center">
        <UIcon name="i-lucide-key-round" class="size-8 text-primary" />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('users.forgot.title') }}
        </h1>
      </div>
      <p v-if="sent" role="status" class="text-sm">
        {{ t('users.forgot.sent') }}
      </p>
      <UForm
        v-else
        :validate-on="['input', 'change']"
        :schema="ForgotPasswordInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <p class="text-sm text-muted">
          {{ t('users.forgot.intro') }}
        </p>
        <UFormField :label="t('users.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="username"
            class="w-full"
          />
        </UFormField>
        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          :description="errorMessage"
        />
        <UButton
          type="submit"
          :label="t('users.forgot.submit')"
          block
          :loading="loading"
        />
      </UForm>
      <ULink to="/login" class="mt-4 block text-center text-sm text-muted hover:text-default">
        {{ t('users.forgot.back') }}
      </ULink>
    </UPageCard>
  </div>
</template>
