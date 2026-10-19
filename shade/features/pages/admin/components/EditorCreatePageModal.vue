<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreatePageInput, type PageWithDraft } from '../../shared/pages'

const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()

const state = reactive<{ title?: string, slug?: string }>({})
const form = useTemplateRef('form')
const saving = ref(false)
const errorMessage = ref<string>()

// The slug follows the title until the user edits the slug field themselves.
const slugEdited = ref(false)
watch(() => state.title, (title) => {
  if (!slugEdited.value) state.slug = slugify(title ?? '')
})

watch(open, (isOpen) => {
  if (!isOpen) return
  Object.assign(state, { title: undefined, slug: undefined })
  slugEdited.value = false
  errorMessage.value = undefined
})

async function onSubmit(event: FormSubmitEvent<CreatePageInput>) {
  saving.value = true
  errorMessage.value = undefined
  try {
    const page = await $fetch<PageWithDraft>('/api/pages', { method: 'POST', body: event.data })
    open.value = false
    await navigateTo(`/pages/${page.id}`)
  } catch (error) {
    const api = apiErrorOf(error)
    const fieldErrors = apiFormErrors(error)
    if (api?.code === 'CONFLICT') form.value?.setErrors([{ name: 'slug', message: api.message }])
    else if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else errorMessage.value = apiErrorMessage(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal v-model:open="open" :title="t('pages.create.title')">
    <template #body>
      <UForm
        ref="form"
        :validate-on="['input', 'change']"
        :schema="CreatePageInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField :label="t('pages.fields.title')" name="title" required>
          <UInput v-model="state.title" class="w-full" autofocus />
        </UFormField>
        <UFormField :label="t('pages.fields.slug')" name="slug" :help="t('pages.create.slugHelp')">
          <UInput v-model="state.slug" class="w-full" @update:model-value="slugEdited = true">
            <template #leading>
              <span class="text-muted">/</span>
            </template>
          </UInput>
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
          <UButton type="submit" :label="t('common.actions.create')" :loading="saving" />
        </div>
      </UForm>
    </template>
  </UModal>
</template>
