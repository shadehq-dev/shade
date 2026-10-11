<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreateUserInput, UpdateUserInput, type Role, type User } from '../../shared/auth'

/** Creates a user (starting with `defaultRole`), or edits name, email and role of `user` when given. */
const props = defineProps<{ user?: User | null, defaultRole?: Role }>()
const emit = defineEmits<{ saved: [user: User] }>()
const open = defineModel<boolean>('open', { default: false })

const editing = computed(() => !!props.user)
const schema = computed(() => (editing.value ? UpdateUserInput : CreateUserInput))
const state = reactive<{ email?: string, name?: string, role?: Role, password?: string }>({})
const form = useTemplateRef('form')
const saving = ref(false)
const errorMessage = ref<string>()

const { t } = useI18n()

const roles = computed<{ label: string, value: Role, description: string }[]>(() => [
  { label: t('users.roles.admin'), value: 'admin', description: t('users.form.roleDescriptions.admin') },
  { label: t('users.roles.editor'), value: 'editor', description: t('users.form.roleDescriptions.editor') },
  { label: t('users.roles.ai'), value: 'ai', description: t('users.form.roleDescriptions.ai') }
])

watch(open, (isOpen) => {
  if (!isOpen) return
  errorMessage.value = undefined
  Object.assign(state, { email: props.user?.email, name: props.user?.name, role: props.user?.role ?? props.defaultRole ?? 'editor', password: undefined })
})

async function onSubmit(event: FormSubmitEvent<CreateUserInput | UpdateUserInput>) {
  saving.value = true
  errorMessage.value = undefined
  try {
    const body = { ...event.data }
    // AI users authenticate with tokens only; never send a password for them.
    if (body.role === 'ai' && 'password' in body) delete body.password
    const user = props.user
      ? await $fetch<User>(`/api/users/${props.user.id}`, { method: 'PATCH', body })
      : await $fetch<User>('/api/users', { method: 'POST', body })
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
  <UModal v-model:open="open" :title="editing ? t('users.form.editTitle') : t('users.form.createTitle')">
    <template #body>
      <UForm
        ref="form"
        :schema="schema"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('users.fields.name')" name="name" required>
          <UInput v-model="state.name" class="w-full" autofocus />
        </UFormField>
        <UFormField :label="t('users.fields.email')" name="email" required>
          <UInput
            v-model="state.email"
            type="email"
            autocomplete="off"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('users.fields.role')" name="role" required>
          <USelect v-model="state.role" :items="roles" class="w-full" />
        </UFormField>
        <UFormField
          v-if="!editing && state.role !== 'ai'"
          :label="t('users.fields.password')"
          name="password"
          :help="t('users.form.passwordHelp')"
        >
          <UInput
            v-model="state.password"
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
