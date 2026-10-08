<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { UpdatePageMetaInput, type Page, type PageWithDraft } from '@shadecms/shade/schema'

/**
 * Title, slug and SEO for a page. Saved as its own version; when the page is live without other pending changes
 * the change goes live at once, otherwise with the next publish.
 */
const props = defineProps<{ page: PageWithDraft }>()
const emit = defineEmits<{ saved: [page: Page] }>()

const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const form = useTemplateRef('form')
const saving = ref(false)

const initial = () => ({
  title: props.page.title,
  slug: props.page.slug,
  seo: { ...props.page.seo }
})
const state = reactive(initial())
watch(() => props.page, () => Object.assign(state, initial()))

async function onSubmit(event: FormSubmitEvent<UpdatePageMetaInput>) {
  const slugChanged = event.data.slug !== undefined && event.data.slug !== props.page.slug
  if (slugChanged && props.page.status === 'published') {
    const ok = await confirm({
      title: 'Change the address of a live page?',
      description: `Links to /${props.page.slug} from other websites and search engines will stop working.`,
      confirmLabel: 'Change slug'
    })
    if (!ok) return
  }
  saving.value = true
  try {
    const page = await $fetch<Page>(`/api/pages/${props.page.id}`, { method: 'PATCH', body: event.data })
    emit('saved', page)
    toast.add({
      title: 'Page settings saved',
      description: props.page.status === 'published' && !props.page.hasUnpublishedChanges
        ? 'The site will rebuild.'
        : props.page.status === 'published' ? 'They go live with the next publish.' : undefined,
      color: 'success'
    })
  } catch (error) {
    const api = apiErrorOf(error)
    const fieldErrors = apiFormErrors(error)
    if (api?.code === 'CONFLICT') form.value?.setErrors([{ name: 'slug', message: api.message }])
    else if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: 'Could not save the page settings', description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UForm
    ref="form"
    :schema="UpdatePageMetaInput"
    :state="state"
    :disabled="!can('pages.update')"
    class="flex flex-col gap-4"
    @submit="onSubmit"
  >
    <UFormField label="Title" name="title" required>
      <UInput v-model="state.title" class="w-full" />
    </UFormField>
    <UFormField label="Slug" name="slug" help="Empty for the home page.">
      <UInput v-model="state.slug" class="w-full">
        <template #leading>
          <span class="text-muted">/</span>
        </template>
      </UInput>
    </UFormField>

    <USeparator label="SEO" />

    <UFormField label="SEO title" name="seo.title" help="Defaults to the page title.">
      <UInput v-model="state.seo.title" class="w-full" />
    </UFormField>
    <UFormField label="Meta description" name="seo.description">
      <UTextarea v-model="state.seo.description" :rows="3" class="w-full" />
    </UFormField>
    <UFormField label="Social image" name="seo.image" help="Shown when the page is shared. Falls back to the site default.">
      <FieldImage v-model="state.seo.image" :field="{ kind: 'image', name: 'image', label: 'Social image', aspectRatio: '1200/630' }" />
    </UFormField>
    <UFormField label="Hide from search engines" name="seo.noindex">
      <USwitch v-model="state.seo.noindex" />
    </UFormField>

    <UButton
      type="submit"
      label="Save settings"
      class="w-fit"
      :loading="saving"
    />
  </UForm>
</template>
