<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { LoginInput } from '../../shared/auth'

definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('users.login.pageTitle') })

const state = reactive<Partial<LoginInput>>({
  email: undefined,
  password: undefined
})
const loading = ref(false)
const errorMessage = ref<string>()

const { login } = useSession()

async function onSubmit(event: FormSubmitEvent<LoginInput>) {
  loading.value = true
  errorMessage.value = undefined
  try {
    await login(event.data)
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
        <UIcon name="i-lucide-ship" class="size-8 text-primary" />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('users.login.title') }}
        </h1>
      </div>

      <UForm
        :schema="LoginInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('users.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="username"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('users.fields.password')" name="password" required>
          <UInput
            v-model="state.password"
            type="password"
            autocomplete="current-password"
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
          :label="t('users.login.submit')"
          block
          :loading="loading"
        />
      </UForm>
    </UPageCard>
  </div>
</template>
