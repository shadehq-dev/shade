<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreateTeamMemberInput, UpdateTeamMemberInput, type TeamRole, type TeamMember } from '../../shared/auth'
import type { CustomRole } from '../../shared/roles'

/**
 * Creates a user (starting with `defaultRole`), or edits name, email and role of `user` when given. A new user without
 * a password can get the invitation at once (decision 16; on by default, shown when email is set up). On one's own
 * row (`self`) the role is locked: nobody changes their own role. Editors can get a custom role (decision 0006).
 */
const props = defineProps<{ user?: TeamMember | null, defaultRole?: TeamRole, self?: boolean }>()
const emit = defineEmits<{ saved: [user: TeamMember] }>()
const open = defineModel<boolean>('open', { default: false })

const editing = computed(() => !!props.user)
const schema = computed(() => (editing.value ? UpdateTeamMemberInput : CreateTeamMemberInput))
const state = reactive<{ email?: string, name?: string, role?: TeamRole, password?: string, invite?: boolean, customRole?: string }>({})
/** The select needs a value for "none": the editor defaults. */
const DEFAULTS = 'editor-defaults'
const customRoles = ref<CustomRole[]>([])
/** Whether email is set up, so an invitation can go out; read once when the dialog first opens. */
const emailReady = ref(false)
// An emptied password field means "no password" (the invitation then sets one), not a too-short password.
watch(() => state.password, (value) => {
  if (value === '') state.password = undefined
})
const canInvite = computed(() => !editing.value && state.role !== 'ai' && !state.password && emailReady.value)
const form = useTemplateRef('form')
const saving = ref(false)
const errorMessage = ref<string>()

const { t } = useI18n()
const toast = useToast()

const customRoleItems = computed(() => [{ label: t('team.form.editorDefaults'), value: DEFAULTS }, ...customRoles.value.map(role => ({ label: role.name, value: role.key }))])

const roles = computed<{ label: string, value: TeamRole, description: string }[]>(() => [
  { label: t('team.roles.admin'), value: 'admin', description: t('team.form.roleDescriptions.admin') },
  { label: t('team.roles.editor'), value: 'editor', description: t('team.form.roleDescriptions.editor') },
  { label: t('team.roles.ai'), value: 'ai', description: t('team.form.roleDescriptions.ai') }
])

watch(open, async (isOpen) => {
  if (!isOpen) return
  errorMessage.value = undefined
  Object.assign(state, { email: props.user?.email, name: props.user?.name, role: props.user?.role ?? props.defaultRole ?? 'editor', password: undefined, invite: true, customRole: props.user?.customRole?.key ?? DEFAULTS })
  customRoles.value = await $fetch<CustomRole[]>('/api/roles').catch(() => [])
  if (!editing.value && !emailReady.value) {
    emailReady.value = await $fetch<{ configured: boolean }>('/api/email/settings').then(view => view.configured, () => false)
  }
})

async function onSubmit(event: FormSubmitEvent<CreateTeamMemberInput | UpdateTeamMemberInput>) {
  saving.value = true
  errorMessage.value = undefined
  try {
    const body: Record<string, unknown> = { ...event.data }
    // AI users authenticate with tokens only; never send a password for them.
    if (body.role === 'ai' && 'password' in body) delete body.password
    // Editors only: the chosen custom role, or none (the editor defaults).
    if (body.role === 'editor' && !props.self) body.customRole = state.customRole && state.customRole !== DEFAULTS ? state.customRole : null
    else delete body.customRole
    if (!editing.value) body.invite = canInvite.value && !!state.invite
    else delete body.invite
    const user = props.user
      ? await $fetch<TeamMember>(`/api/team/${props.user.id}`, { method: 'PATCH', body })
      : await $fetch<TeamMember & { invitationSent?: false }>('/api/team', { method: 'POST', body })
    // Created, but the invitation did not go: say so, and where to send it again (review F2).
    if ('invitationSent' in user && user.invitationSent === false) toast.add({ title: t('team.form.inviteNotSent', { email: user.email }), color: 'warning' })
    emit('saved', user)
    open.value = false
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else errorMessage.value = apiErrorMessage(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="editing ? t('team.form.editTitle') : t('team.form.createTitle')">
    <template #body>
      <UForm
        ref="form"
        :validate-on="['input', 'change']"
        :schema="schema"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('team.fields.name')" name="name" required>
          <UInput v-model="state.name" class="w-full" autofocus />
        </UFormField>
        <UFormField :label="t('team.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="off"
            class="w-full"
          />
        </UFormField>
        <UFormField
          :label="t('team.fields.role')"
          name="role"
          required
          :help="self ? t('team.form.ownRole') : undefined"
        >
          <USelect
            v-model="state.role"
            :items="roles"
            class="w-full"
            :disabled="self"
          />
        </UFormField>
        <UFormField
          v-if="state.role === 'editor' && customRoles.length"
          :label="t('team.form.customRole')"
          name="customRole"
          :help="t('team.form.customRoleHelp')"
        >
          <USelect
            v-model="state.customRole"
            :items="customRoleItems"
            class="w-full"
            :disabled="self"
          />
        </UFormField>
        <UFormField
          v-if="!editing && state.role !== 'ai'"
          :label="t('team.fields.password')"
          name="password"
          :help="t('team.form.passwordHelp')"
        >
          <UInput
            v-model="state.password"
            type="password"
            autocomplete="new-password"
            class="w-full"
          />
        </UFormField>

        <UCheckbox
          v-if="canInvite"
          v-model="state.invite"
          :label="t('team.form.invite')"
          :description="t('team.form.inviteHelp')"
        />

        <UAlert
          v-if="errorMessage"
          color="error"
          variant="subtle"
          :description="errorMessage"
        />

        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            :label="t('common.actions.cancel')"
            @click="open = false"
          />
          <UButton type="submit" :label="editing ? t('common.actions.save') : t('common.actions.create')" :loading="saving" />
        </div>
      </UForm>
    </template>
  </UModal>
</template>
