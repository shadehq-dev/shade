<script setup lang="ts">
import * as z from 'zod'
import { OwnerSetupInput } from '../../shared/auth.ts'

/**
 * The owner's account on a fresh instance (decision 0009 point 2): open only while no team member exists, on the
 * admin's own address, with the one-time code from the startup log. Once the owner exists the API answers 404 here,
 * and this page leads to sign-in. After creating it, the owner is signed in and led to the first run (batch RS6d);
 * two-factor or a passkey comes after that.
 */
definePageMeta({ layout: false, public: true })
const { t } = useI18n()
useSeoMeta({ title: () => t('team.owner.title') })

const open = await $fetch<{ open: true }>('/api/auth/owner-setup').then(() => true, () => false)
if (!open) await navigateTo('/login', { replace: true })

const Schema = computed(() => OwnerSetupInput.extend({ repeat: z.string() })
  .refine(value => value.password === value.repeat, { path: ['repeat'], message: t('team.reset.mismatch') }))
const state = reactive({ code: '', name: '', email: '', password: '', repeat: '' })
const loading = ref(false)
const errorMessage = ref<string>()
const session = useSession()

async function onSubmit() {
  loading.value = true
  errorMessage.value = undefined
  try {
    const { repeat: _repeat, ...body } = state
    await $fetch('/api/auth/owner-setup', { method: 'POST', body })
    await session.fetch({ force: true })
    // After the owner is made, the first run (batch RS6d) leads: language, then a flavour. `SHADE_FLAVOUR` chose
    // already at the sign-in above, so the step then answers done and this leads home instead.
    await navigateTo('/first-run')
  } catch (error) {
    // Someone else finished it first, in another tab or browser: signing in is what is left.
    if ((error as { statusCode?: number }).statusCode === 404) return navigateTo('/login', { replace: true })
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
        <UColorModeImage
          light="/brand/shade-logo-ink.svg"
          dark="/brand/shade-logo-white.svg"
          alt="SHADE"
          class="mb-2 h-8 w-auto"
        />
        <h1 class="text-xl font-semibold text-highlighted">
          {{ t('team.owner.title') }}
        </h1>
        <p class="text-sm text-muted">
          {{ t('team.owner.intro') }}
        </p>
      </div>
      <UForm
        :validate-on="['input', 'change']"
        :schema="Schema"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField
          :label="t('team.owner.code')"
          name="code"
          :help="t('team.owner.codeHelp')"
          required
        >
          <UInput
            v-model="state.code"
            autocomplete="one-time-code"
            spellcheck="false"
            class="w-full font-mono"
          />
        </UFormField>
        <UFormField :label="t('team.fields.name')" name="name" required>
          <UInput v-model="state.name" autocomplete="name" class="w-full" />
        </UFormField>
        <UFormField :label="t('team.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="email"
            class="w-full"
          />
        </UFormField>
        <UFormField
          :label="t('team.owner.password')"
          name="password"
          :help="t('team.reset.help')"
          required
        >
          <UInput
            v-model="state.password"
            type="password"
            autocomplete="new-password"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('team.reset.repeat')" name="repeat" required>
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
          :label="t('team.owner.submit')"
          block
          :loading="loading"
        />
      </UForm>
    </UPageCard>
  </div>
</template>
