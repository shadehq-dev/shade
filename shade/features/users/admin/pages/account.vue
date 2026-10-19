<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { ChangePasswordInput, RequestEmailChangeInput, UpdateOwnProfileInput } from '../../shared/auth'

const { t } = useI18n()
const toast = useToast()
useSeoMeta({ title: () => t('users.account.title') })

const session = useSession()
const { user } = session

/** Own name (decision 17): saved at once. */
const profile = reactive<Partial<UpdateOwnProfileInput>>({ name: user.value?.name })
watch(() => user.value?.name, (name) => {
  profile.name = name
})
const savingName = ref(false)
async function onSaveName(event: FormSubmitEvent<UpdateOwnProfileInput>) {
  savingName.value = true
  try {
    await $fetch('/api/account/profile', { method: 'PATCH', body: event.data })
    await session.fetch()
    toast.add({ title: t('users.account.nameSaved'), color: 'success' })
  } catch (error) {
    toast.add({ title: t('users.account.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    savingName.value = false
  }
}

/** Own email (decision 17): the new address confirms it with an emailed link; until then nothing changes. */
const emailChange = reactive<Partial<RequestEmailChangeInput>>({ email: undefined, currentPassword: undefined })
const sendingEmail = ref(false)
/** The server's answer per field (a wrong password, the same address), shown under that field. */
const emailErrors = ref<Record<string, string>>({})
async function onChangeEmail(event: FormSubmitEvent<RequestEmailChangeInput>) {
  sendingEmail.value = true
  emailErrors.value = {}
  try {
    await $fetch('/api/account/email', { method: 'POST', body: event.data })
    toast.add({ title: t('users.account.emailSent', { email: event.data.email }), description: t('users.account.emailSentDescription'), color: 'success' })
    Object.assign(emailChange, { email: undefined, currentPassword: undefined })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) emailErrors.value = Object.fromEntries(fieldErrors.map(issue => [issue.name, issue.message]))
    else toast.add({ title: t('users.account.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    sendingEmail.value = false
  }
}

const password = reactive<Partial<ChangePasswordInput>>({
  currentPassword: undefined,
  newPassword: undefined
})

const form = useTemplateRef('form')
const saving = ref(false)

async function onChangePassword(event: FormSubmitEvent<ChangePasswordInput>) {
  saving.value = true
  try {
    // The API signs out every other session and re-issues this browser's cookie.
    await $fetch('/api/account/password', { method: 'POST', body: event.data })
    password.currentPassword = undefined
    password.newPassword = undefined
    form.value?.clear()
    toast.add({ title: t('users.account.passwordChanged'), description: t('users.account.passwordChangedDescription'), color: 'success' })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('users.account.passwordChangeFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UDashboardPanel id="account" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <UDashboardNavbar :title="t('users.account.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full flex-col gap-4 sm:gap-6 lg:max-w-2xl lg:gap-12">
        <UPageCard :title="t('users.account.profile')" variant="subtle">
          <UForm
            :validate-on="['input', 'change']"
            :schema="UpdateOwnProfileInput"
            :state="profile"
            class="flex flex-col gap-4"
            @submit="onSaveName"
          >
            <UFormField :label="t('users.fields.name')" name="name" required>
              <UInput v-model="profile.name" class="w-full" autocomplete="name" />
            </UFormField>
            <UButton
              type="submit"
              :label="t('users.account.saveName')"
              class="w-fit"
              :loading="savingName"
              :disabled="profile.name === user?.name"
            />
          </UForm>
          <dl class="mt-4 grid grid-cols-[8rem_1fr] gap-2 text-sm">
            <dt class="text-muted">
              {{ t('users.fields.email') }}
            </dt>
            <dd>{{ user?.email }}</dd>
            <dt class="text-muted">
              {{ t('users.fields.role') }}
            </dt>
            <dd class="capitalize">
              {{ user?.role ? t(`users.roles.${user.role}`) : '' }}
            </dd>
          </dl>
        </UPageCard>

        <UPageCard :title="t('users.account.changeEmail')" :description="t('users.account.changeEmailHelp')" variant="subtle">
          <UForm
            :validate-on="['input', 'change']"
            :schema="RequestEmailChangeInput"
            :state="emailChange"
            class="flex flex-col gap-4"
            @submit="onChangeEmail"
          >
            <UFormField
              :label="t('users.account.newEmail')"
              name="email"
              required
              :error="emailErrors.email"
            >
              <UInput
                v-model="emailChange.email"
                type="email"
                autocomplete="email"
                class="w-full"
              />
            </UFormField>
            <UFormField
              :label="t('users.fields.currentPassword')"
              name="currentPassword"
              required
              :error="emailErrors.currentPassword"
            >
              <UInput
                v-model="emailChange.currentPassword"
                type="password"
                autocomplete="current-password"
                class="w-full"
              />
            </UFormField>
            <UButton
              type="submit"
              :label="t('users.account.sendEmailLink')"
              class="w-fit"
              :loading="sendingEmail"
            />
          </UForm>
        </UPageCard>

        <UPageCard :title="t('users.fields.password')" :description="t('users.account.passwordHelp')" variant="subtle">
          <UForm
            ref="form"
            :validate-on="['input', 'change']"
            :schema="ChangePasswordInput"
            :state="password"
            class="flex flex-col gap-4"
            @submit="onChangePassword"
          >
            <UFormField :label="t('users.fields.currentPassword')" name="currentPassword" required>
              <UInput
                v-model="password.currentPassword"
                type="password"
                autocomplete="current-password"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('users.fields.newPassword')" name="newPassword" required>
              <UInput
                v-model="password.newPassword"
                type="password"
                autocomplete="new-password"
                class="w-full"
              />
            </UFormField>
            <UButton
              type="submit"
              :label="t('users.account.changePassword')"
              class="w-fit"
              :loading="saving"
            />
          </UForm>
        </UPageCard>

        <AccountSecurity />
      </div>
    </template>
  </UDashboardPanel>
</template>
