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
/** `password` first; `code` when the editor has two-factor. */
const step = ref<'password' | 'code'>('password')
const code = reactive({ code: '', backup: false, trustDevice: false })
const loading = ref(false)
const errorMessage = ref<string>()

const { login, verifyTwoFactor, enterAfterPasskey } = useSession()
const passkeys = usePasskeys()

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
  if (failed) throw new Error(t('users.login.passkeyFailed'))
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
          light="/shade-logo-ink.svg"
          dark="/shade-logo-white.svg"
          alt="SHADE"
          class="mb-2 h-8 w-auto"
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('users.login.title') }}
        </h1>
      </div>

      <UForm
        v-if="step === 'password'"
        :validate-on="['input', 'change']"
        :schema="LoginInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('users.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="username webauthn"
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
        <ULink to="/forgot-password" class="text-center text-sm text-muted hover:text-default">
          {{ t('users.login.forgot') }}
        </ULink>

        <template v-if="passkeys.supported">
          <USeparator :label="t('users.login.or')" />
          <UButton
            :label="t('users.login.withPasskey')"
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
          {{ code.backup ? t('users.login.backupHelp') : t('users.login.codeHelp') }}
        </p>
        <UFormField :label="code.backup ? t('users.login.backupCode') : t('users.login.code')" name="code" required>
          <UInput
            v-model="code.code"
            :inputmode="code.backup ? 'text' : 'numeric'"
            autocomplete="one-time-code"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UCheckbox v-model="code.trustDevice" :label="t('users.login.trustDevice')" />

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          :description="errorMessage"
        />

        <UButton
          type="submit"
          :label="t('users.login.verify')"
          block
          :loading="loading"
        />
        <div class="flex justify-between text-sm">
          <UButton
            variant="link"
            color="neutral"
            :label="code.backup ? t('users.login.useApp') : t('users.login.useBackup')"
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
