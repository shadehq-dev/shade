<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { LoginInput } from '../../shared/auth.ts'

definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('team.login.pageTitle') })

const state = reactive<Partial<LoginInput>>({
  email: undefined,
  password: undefined
})
/** `password` first; `code` when the editor has two-factor. */
const step = ref<'password' | 'code'>('password')
const code = reactive({ code: '', backup: false, trustDevice: false })
const loading = ref(false)
const errorMessage = ref<string>()

const { login, verifyTwoFactor, enterAfterPasskey } = useSession()
const passkeys = usePasskeys()

/** The identity providers the operator set (decision 0009 point 10); `required` when editors sign in only through them. */
const { data: oidc } = await useFetch<{ providers: Array<'microsoft' | 'google' | 'keycloak'>, required: boolean }>('/api/auth/providers', {
  default: () => ({ providers: [], required: false })
})
// A fresh instance has no one to sign in yet: the owner's account comes first (decision 0009 point 2).
if (await $fetch('/api/auth/owner-setup').then(() => true, () => false)) await navigateTo('/create-owner', { replace: true })
// The provider sent the browser back here with an error: one message, whatever the reason.
if (useRoute().query.error) errorMessage.value = t('team.login.providerFailed')

/** Goes to the provider; it sends the browser back to the admin, signed in, or here with an error. */
const onProvider = (provider: string) => attempt(async () => {
  const { url } = await $fetch<{ url: string }>(`/api/auth/oidc/${provider}`, { method: 'POST' })
  window.location.assign(url)
})

async function attempt(action: () => Promise<void>) {
  loading.value = true
  errorMessage.value = undefined
  try {
    await action()
  } catch (error) {
    errorMessage.value = apiErrorMessage(error)
  } finally {
    loading.value = false
  }
}

const onSubmit = (event: FormSubmitEvent<LoginInput>) => attempt(async () => {
  if (await login(event.data) === 'two-factor') step.value = 'code'
})

const onCode = () => attempt(() => verifyTwoFactor({ ...code }))

const onPasskey = () => attempt(async () => {
  const failed = await passkeys.signIn()
  if (failed) throw new Error(t('team.login.passkeyFailed'))
  await enterAfterPasskey()
})

function backToPassword() {
  step.value = 'password'
  code.code = ''
  errorMessage.value = undefined
}
</script>

<template>
  <div class="flex min-h-svh items-center justify-center p-4">
    <UPageCard class="w-full max-w-sm" variant="subtle">
      <div class="mb-6 flex flex-col items-center gap-2 text-center">
        <UColorModeImage
          light="/brand/shade-logo-ink.svg"
          dark="/brand/shade-logo-white.svg"
          alt="SHADE"
          class="mb-2 h-8 w-auto"
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('team.login.title') }}
        </h1>
      </div>

      <div v-if="step === 'password' && oidc.providers.length" class="mb-4 flex flex-col gap-3">
        <p v-if="oidc.required" class="text-sm text-muted">
          {{ t('team.login.providerRequired') }}
        </p>
        <UButton
          v-for="provider in oidc.providers"
          :key="provider"
          :label="t(`team.login.withProvider.${provider}`)"
          icon="i-lucide-log-in"
          color="neutral"
          variant="outline"
          block
          :disabled="loading"
          @click="onProvider(provider)"
        />
        <USeparator :label="t('team.login.or')" />
      </div>

      <UForm
        v-if="step === 'password'"
        :validate-on="['input', 'change']"
        :schema="LoginInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('team.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="username webauthn"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('team.fields.password')" name="password" required>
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
          :label="t('team.login.submit')"
          block
          :loading="loading"
        />
        <ULink to="/forgot-password" class="text-center text-sm text-muted hover:text-default">
          {{ t('team.login.forgot') }}
        </ULink>

        <template v-if="passkeys.supported">
          <USeparator :label="t('team.login.or')" />
          <UButton
            :label="t('team.login.withPasskey')"
            icon="i-lucide-key-round"
            color="neutral"
            variant="outline"
            block
            :disabled="loading"
            @click="onPasskey"
          />
        </template>
      </UForm>

      <form v-else class="flex flex-col gap-4" @submit.prevent="onCode">
        <p class="text-sm text-muted">
          {{ code.backup ? t('team.login.backupHelp') : t('team.login.codeHelp') }}
        </p>
        <UFormField :label="code.backup ? t('team.login.backupCode') : t('team.login.code')" name="code" required>
          <UInput
            v-model="code.code"
            :inputmode="code.backup ? 'text' : 'numeric'"
            autocomplete="one-time-code"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UCheckbox v-model="code.trustDevice" :label="t('team.login.trustDevice')" />

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          :description="errorMessage"
        />

        <UButton
          type="submit"
          :label="t('team.login.verify')"
          block
          :loading="loading"
        />
        <div class="flex justify-between text-sm">
          <UButton
            variant="link"
            color="neutral"
            :label="code.backup ? t('team.login.useApp') : t('team.login.useBackup')"
            class="px-0"
            @click="code.backup = !code.backup"
          />
          <UButton
            variant="link"
            color="neutral"
            :label="t('common.actions.back')"
            class="px-0"
            @click="backToPassword"
          />
        </div>
      </form>
    </UPageCard>
  </div>
</template>
