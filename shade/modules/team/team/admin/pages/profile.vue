<script setup lang="ts">
import type { Form, FormSubmitEvent } from '@nuxt/ui'
import { ChangePasswordInput, RequestEmailChangeInput, UpdateOwnProfileInput } from '../../shared/auth.ts'

const { t } = useI18n()
const toast = useToast()
useSeoMeta({ title: () => t('team.account.title') })

const session = useSession()
const { teamMember } = session
/** Just made on the first visit (create-owner.vue): led to set up a second factor before anything else. */
const newOwner = useRoute().query.secure === 'owner'

/** Own name (decision 17): saved at once. */
const profile = reactive<Partial<UpdateOwnProfileInput>>({ name: teamMember.value?.name })
watch(() => teamMember.value?.name, (name) => {
  profile.name = name
})
const { busy: savingName, run: onSaveName } = useApiAction(async (event: FormSubmitEvent<UpdateOwnProfileInput>) => {
  await $fetch('/api/me/profile', { method: 'PUT', body: event.data })
  // Loaded again, not the copy already there: the team member menu shows the new name.
  await session.fetch({ force: true })
  toast.add({ title: t('team.account.nameSaved'), color: 'success' })
}, { failed: 'team.account.saveFailed' })

/** Own email (decision 17): the new address confirms it with an emailed link; until then nothing changes. */
const emailChange = reactive<Partial<RequestEmailChangeInput>>({ email: undefined, currentPassword: undefined })
const sendingEmail = ref(false)
/** The server's answer per field (a wrong password, the same address), shown under that field. */
const emailErrors = ref<Record<string, string>>({})
async function onChangeEmail(event: FormSubmitEvent<RequestEmailChangeInput>) {
  sendingEmail.value = true
  emailErrors.value = {}
  try {
    await $fetch('/api/me/email', { method: 'POST', body: event.data })
    toast.add({ title: t('team.account.emailSent', { email: event.data.email }), description: t('team.account.emailSentDescription'), color: 'success' })
    Object.assign(emailChange, { email: undefined, currentPassword: undefined })
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) emailErrors.value = Object.fromEntries(fieldErrors.map(issue => [issue.name, issue.message]))
    else toast.add({ title: t('team.account.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    sendingEmail.value = false
  }
}

const password = reactive<Partial<ChangePasswordInput>>({
  currentPassword: undefined,
  newPassword: undefined
})

// Typed here: the template's form uses the action below, which uses this.
const form = useTemplateRef<Form<typeof ChangePasswordInput>>('form')

const { busy: saving, run: onChangePassword } = useApiAction(async (event: FormSubmitEvent<ChangePasswordInput>) => {
  // The API signs out every other session and re-issues this browser's cookie.
  await $fetch('/api/me/password', { method: 'POST', body: event.data })
  password.currentPassword = undefined
  password.newPassword = undefined
  form.value?.clear()
  toast.add({ title: t('team.account.passwordChanged'), description: t('team.account.passwordChangedDescription'), color: 'success' })
}, { failed: 'team.account.passwordChangeFailed', form })
</script>

<template>
  <UDashboardPanel id="account" :ui="{ body: 'lg:py-12' }">
    <template #header>
      <AdminTopBar :title="t('team.account.title')" />
    </template>

    <template #body>
      <AdminPage>
        <AdminFormGrid>
          <UPageCard :title="t('team.account.profile')" variant="subtle">
            <UForm
              :validate-on="['input', 'change']"
              :schema="UpdateOwnProfileInput"
              :state="profile"
              class="flex flex-col gap-4"
              @submit="onSaveName"
            >
              <UFormField :label="t('team.fields.name')" name="name" required>
                <UInput v-model="profile.name" class="w-full" autocomplete="name" />
              </UFormField>
              <UButton
                type="submit"
                :label="t('team.account.saveName')"
                class="w-fit"
                :loading="savingName"
                :disabled="profile.name === teamMember?.name"
              />
            </UForm>
            <dl class="mt-4 grid grid-cols-[8rem_1fr] gap-2 text-sm">
              <dt class="text-muted">
                {{ t('team.fields.email') }}
              </dt>
              <dd>{{ teamMember?.email }}</dd>
              <dt class="text-muted">
                {{ t('team.fields.role') }}
              </dt>
              <dd class="capitalize">
                {{ teamMember?.role ? t(`team.roles.${teamMember.role}`) : '' }}
              </dd>
            </dl>
          </UPageCard>

          <UPageCard :title="t('team.account.changeEmail')" :description="t('team.account.changeEmailHelp')" variant="subtle">
            <UForm
              :validate-on="['input', 'change']"
              :schema="RequestEmailChangeInput"
              :state="emailChange"
              class="flex flex-col gap-4"
              @submit="onChangeEmail"
            >
              <UFormField
                :label="t('team.account.newEmail')"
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
                :label="t('team.fields.currentPassword')"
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
                :label="t('team.account.sendEmailLink')"
                class="w-fit"
                :loading="sendingEmail"
              />
            </UForm>
          </UPageCard>

          <UPageCard :title="t('team.fields.password')" :description="t('team.account.passwordHelp')" variant="subtle">
            <UForm
              ref="form"
              :validate-on="['input', 'change']"
              :schema="ChangePasswordInput"
              :state="password"
              class="flex flex-col gap-4"
              @submit="onChangePassword"
            >
              <UFormField :label="t('team.fields.currentPassword')" name="currentPassword" required>
                <UInput
                  v-model="password.currentPassword"
                  type="password"
                  autocomplete="current-password"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('team.fields.newPassword')" name="newPassword" required>
                <UInput
                  v-model="password.newPassword"
                  type="password"
                  autocomplete="new-password"
                  class="w-full"
                />
              </UFormField>
              <UButton
                type="submit"
                :label="t('team.account.changePassword')"
                class="w-fit"
                :loading="saving"
              />
            </UForm>
          </UPageCard>
        </AdminFormGrid>

        <UAlert
          v-if="newOwner"
          role="status"
          color="info"
          variant="subtle"
          icon="i-lucide-shield-check"
          :title="t('team.owner.secureTitle')"
          :description="t('team.owner.secureText')"
        />
        <AccountSecurity />
      </AdminPage>
    </template>
  </UDashboardPanel>
</template>
