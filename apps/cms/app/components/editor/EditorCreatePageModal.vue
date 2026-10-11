<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { CreatePageInput, type PageWithDraft } from '@shadecms/shade/schema'

const open = defineModel<boolean>('open', { default: false })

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
  <UModal v-model:open="open" title="New page">
    <template #body>
      <UForm
        ref="form"
        :schema="CreatePageInput"
        :state="state"
        class="flex flex-col gap-4"
        @submit="onSubmit"
      >
        <UFormField label="Title" name="title" required>
          <UInput v-model="state.title" class="w-full" autofocus />
        </UFormField>
        <UFormField label="Slug" name="slug" help="Leave empty for the home page.">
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
            label="Cancel"
            @click="open = false"
          />
          <UButton type="submit" label="Create" :loading="saving" />
        </div>
      </UForm>
    </template>
  </UModal>
</template>
