<script setup lang="ts">
import * as z from 'zod'
import { Password } from '../../shared/auth'

/**
 * Choosing a password with an emailed link (known issue 3.5): a reset, or an invitation. The token comes from the
 * link; after saving, every session of the account has ended and the editor signs in with the new password.
 */
definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.reset.title') })

const token = computed(() => String(useRoute().query.token ?? ''))
const Schema = computed(() => z.object({ newPassword: Password, repeat: z.string() })
  .refine(value => value.newPassword === value.repeat, { path: ['repeat'], message: t('users.reset.mismatch') }))
const state = reactive({ newPassword: '', repeat: '' })
const done = ref(false)
const loading = ref(false)
const errorMessage = ref<string>()

async function onSubmit() {
  loading.value = true
  errorMessage.value = undefined
  try {
    await $fetch('/api/auth/reset-password', { method: 'POST', body: { token: token.value, newPassword: state.newPassword } })
    done.value = true
  } catch (error) {
    // A used, expired or made-up link: say so in the editor's language.
    errorMessage.value = apiFormErrors(error).some(issue => issue.name === 'token') ? t('users.reset.invalidLink') : apiErrorMessage(error)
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
          {{ t('users.reset.title') }}
        </h1>
      </div>
      <div v-if="done" class="flex flex-col gap-4">
        <p role="status" class="text-sm">
          {{ t('users.reset.done') }}
        </p>
        <UButton to="/login" :label="t('users.reset.signIn')" block />
      </div>
      <UForm
        v-else
        :validate-on="['input', 'change']"
        :schema="Schema"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField
          :label="t('users.reset.newPassword')"
          name="newPassword"
          :help="t('users.reset.help')"
          required
        >
          <UInput
            v-model="state.newPassword"
            type="password"
            autocomplete="new-password"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('users.reset.repeat')" name="repeat" required>
          <UInput
            v-model="state.repeat"
            type="password"
            autocomplete="new-password"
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
          :label="t('users.reset.submit')"
          block
          :loading="loading"
        />
      </UForm>
    </UPageCard>
  </div>
</template>
