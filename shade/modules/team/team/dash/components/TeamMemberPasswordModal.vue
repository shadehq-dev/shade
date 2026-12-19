<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { Password, type TeamMember } from '../../shared/auth.ts'
import * as z from 'zod'

/** Sets another team member's password (admins). Their sessions are signed out by the API. */
const props = defineProps<{ teamMember: TeamMember | null }>()
const emit = defineEmits<{ saved: [] }>()
const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()

const schema = z.object({ newPassword: Password })
const state = reactive<{ newPassword?: string }>({})
const form = useTemplateRef('form')
const saving = ref(false)
const errorMessage = ref<string>()

watch(open, (isOpen) => {
  if (!isOpen) return
  state.newPassword = undefined
  errorMessage.value = undefined
})

async function onSubmit(event: FormSubmitEvent<z.output<typeof schema>>) {
  if (!props.teamMember) return
  saving.value = true
  errorMessage.value = undefined
  try {
    await $fetch('/api/me/password', { method: 'POST', body: { memberId: props.teamMember.id, newPassword: event.data.newPassword } })
    emit('saved')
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
  <UModal v-model:open="open" :title="t('team.passwordModal.title', { name: teamMember?.name ?? '' })">
    <template #body>
      <UForm
        ref="form"
        :validate-on="['input', 'change']"
        :schema="schema"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField
          :label="t('team.fields.newPassword')"
          name="newPassword"
          :help="t('team.passwordModal.help')"
          required
        >
          <UInput
            v-model="state.newPassword"
            type="password"
            autocomplete="new-password"
            class="w-full"
            autofocus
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
          <UButton type="submit" :label="t('team.passwordModal.submit')" :loading="saving" />
        </div>
      </UForm>
    </template>
  </UModal>
</template>
