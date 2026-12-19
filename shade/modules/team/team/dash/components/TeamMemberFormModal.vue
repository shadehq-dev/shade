<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreateTeamMemberInput, UpdateTeamMemberInput, type TeamRole, type TeamMember } from '../../shared/auth.ts'
import type { CustomRole } from '../../shared/roles.ts'

/**
 * Creates a team member (starting with `defaultRole`), or edits name, email and role of `team member` when given. A new team member without
 * a password can get the invitation at once (decision 16; on by default, shown when email is set up). On one's own
 * row (`self`) the role is locked: nobody changes their own role. Editors can get a custom role (decision 0010).
 * `managed`: an editor whose module role manages others (module roles) invites editors into the roles it manages and
 * moves them between those; a password, the email and the name stay with admins once a member exists.
 * `reactivate`: a member whose module role went (`needsRole`) comes back with the role chosen here, in one request.
 * An edit sends only the fields changed here, against the member as the form read them: when someone else changed them
 * meanwhile, the form says so and offers to reload (`stale`: the page reads the member again and passes them back).
 */
const props = defineProps<{ teamMember?: TeamMember | null, defaultRole?: TeamRole, self?: boolean, managed?: boolean, reactivate?: boolean }>()
const emit = defineEmits<{ saved: [teamMember: TeamMember], stale: [] }>()
const open = defineModel<boolean>('open', { default: false })

const editing = computed(() => !!props.teamMember)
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
const canInvite = computed(() => !editing.value && state.role !== 'ai' && !state.password && emailReady.value && !props.managed)
const form = useTemplateRef('form')
const saving = ref(false)
const errorMessage = ref<string>()
/** Someone else changed the member while the form was open: nothing more is sent until they are read again. */
const conflict = ref(false)

const { t } = useI18n()
const toast = useToast()

const roleName = useRoleName()
const customRoleItems = computed(() => [...(props.managed ? [] : [{ label: t('team.form.editorDefaults'), value: DEFAULTS }]), ...customRoles.value.map(role => ({ label: roleName(role), value: role.key }))])

const roles = computed<{ label: string, value: TeamRole, description: string }[]>(() => [
  { label: t('team.roles.admin'), value: 'admin', description: t('team.form.roleDescriptions.admin') },
  { label: t('team.roles.editor'), value: 'editor', description: t('team.form.roleDescriptions.editor') },
  { label: t('team.roles.ai'), value: 'ai', description: t('team.form.roleDescriptions.ai') }
])

/** The form as the member is now (or empty for a new one). */
function fill() {
  errorMessage.value = undefined
  conflict.value = false
  Object.assign(state, { email: props.teamMember?.email, name: props.teamMember?.name, role: props.managed ? 'editor' : props.teamMember?.role ?? props.defaultRole ?? 'editor', password: undefined, invite: true, customRole: props.teamMember?.customRole?.key ?? DEFAULTS })
}

// The member read again after a conflict: the form starts over from them.
watch(() => props.teamMember, () => {
  if (open.value && conflict.value) fill()
})

watch(open, async (isOpen) => {
  if (!isOpen) return
  fill()
  // The roles the caller may give: every custom role for an admin, those it manages for a module role (module roles).
  customRoles.value = await $fetch<CustomRole[]>('/api/team/roles').catch(() => [])
  if (props.managed && state.customRole === DEFAULTS) state.customRole = customRoles.value[0]?.key ?? DEFAULTS
  if (!editing.value && !emailReady.value && !props.managed) {
    emailReady.value = await $fetch<{ configured: boolean }>('/api/email/settings').then(view => view.configured, () => false)
  }
})

async function onSubmit(event: FormSubmitEvent<CreateTeamMemberInput | UpdateTeamMemberInput>) {
  saving.value = true
  errorMessage.value = undefined
  try {
    const body: Record<string, unknown> = { ...event.data }
    // AI team members authenticate with tokens only; never send a password for them.
    if (body.role === 'ai' && 'password' in body) delete body.password
    // Editors only: the chosen custom role, or none (the editor defaults).
    if (body.role === 'editor' && !props.self) body.customRole = state.customRole && state.customRole !== DEFAULTS ? state.customRole : null
    else delete body.customRole
    if (!editing.value) body.invite = props.managed || (canInvite.value && !!state.invite)
    else delete body.invite
    // The role chosen here, with the editor defaults as a choice of their own, reactivates them.
    if (props.reactivate) body.active = true
    // A module role changes a member's role only; it invites, never sets a password.
    if (props.managed) {
      delete body.password
      if (editing.value) {
        delete body.email
        delete body.name
        delete body.role
      }
    }
    // An edit sends only what changed here (a stale role never goes back), against the member as read (concurrency pass CP1).
    if (props.teamMember) {
      const before = props.teamMember
      if (body.email === before.email) delete body.email
      if (body.name === before.name) delete body.name
      // Reactivating sends the role chosen, changed or not: it is what brings them back.
      if (!props.reactivate) {
        const roleSame = body.role === before.role
        if (roleSame) delete body.role
        if (roleSame && 'customRole' in body && body.customRole === (before.customRole?.key ?? null)) delete body.customRole
      }
      body.baseUpdatedAt = before.updatedAt
    }
    const teamMember = props.teamMember
      ? await $fetch<TeamMember>(`/api/team/${props.teamMember.id}`, { method: 'PATCH', body })
      : await $fetch<TeamMember & { invitationSent?: false }>('/api/team', { method: 'POST', body })
    // Created, but the invitation did not go: say so, and where to send it again (review F2).
    if ('invitationSent' in teamMember && teamMember.invitationSent === false) toast.add({ title: t('team.form.inviteNotSent', { email: teamMember.email }), color: 'warning' })
    emit('saved', teamMember)
    open.value = false
  } catch (error) {
    const fieldErrors = apiFormErrors(error)
    if (isChangedMeanwhile(error)) conflict.value = true
    else if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else errorMessage.value = apiErrorMessage(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="reactivate ? t('team.form.reactivateTitle') : editing ? t('team.form.editTitle') : t('team.form.createTitle')">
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
          <UInput
            v-model="state.name"
            class="w-full"
            autofocus
            :disabled="managed && editing"
          />
        </UFormField>
        <UFormField :label="t('team.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="off"
            class="w-full"
            :disabled="managed && editing"
          />
        </UFormField>
        <UFormField
          v-if="!managed"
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
          v-if="!editing && state.role !== 'ai' && !managed"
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

        <p v-if="reactivate" class="text-sm text-muted">
          {{ t('team.form.reactivateHelp') }}
        </p>
        <p v-if="managed && !editing" class="text-sm text-muted">
          {{ t('team.form.managedInvite') }}
        </p>
        <UCheckbox
          v-if="canInvite"
          v-model="state.invite"
          :label="t('team.form.invite')"
          :description="t('team.form.inviteHelp')"
        />

        <ChangedMeanwhileAlert v-if="conflict" test-id="team-member-conflict" @reload="emit('stale')" />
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
          <UButton
            type="submit"
            :label="editing ? t('common.actions.save') : t('common.actions.create')"
            :loading="saving"
            :disabled="conflict"
          />
        </div>
      </UForm>
    </template>
  </UModal>
</template>
