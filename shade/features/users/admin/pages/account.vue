<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { ChangePasswordInput } from '../../shared/auth'

const { t } = useI18n()
useSeoMeta({ title: () => t('users.account.title') })

const { user } = useSession()

const password = reactive<Partial<ChangePasswordInput>>({
  currentPassword: undefined,
  newPassword: undefined
})

const toast = useToast()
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
          <dl class="grid grid-cols-[8rem_1fr] gap-2 text-sm">
            <dt class="text-muted">
              {{ t('users.fields.name') }}
            </dt>
            <dd>{{ user?.name }}</dd>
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

        <UPageCard :title="t('users.fields.password')" :description="t('users.account.passwordHelp')" variant="subtle">
          <UForm
            ref="form"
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
