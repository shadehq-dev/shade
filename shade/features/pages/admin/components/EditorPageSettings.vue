<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { UpdatePageMetaInput, type Page, type PageWithDraft } from '../../shared/pages'

/**
 * Title, slug and SEO for a page. Saved as its own version; when the page is live without other pending changes
 * the change goes live at once, otherwise with the next publish.
 */
const props = defineProps<{ page: PageWithDraft }>()
const emit = defineEmits<{ saved: [page: Page] }>()

const { t } = useI18n()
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
      title: t('pages.settings.slugChange.confirmTitle'),
      description: t('pages.settings.slugChange.confirmDescription', { slug: props.page.slug }),
      confirmLabel: t('pages.settings.slugChange.confirmLabel')
    })
    if (!ok) return
  }
  saving.value = true
  try {
    const page = await $fetch<Page>(`/api/pages/${props.page.id}`, { method: 'PATCH', body: event.data })
    emit('saved', page)
    toast.add({
      title: t('pages.settings.saved'),
      description: props.page.status === 'published' && !props.page.hasUnpublishedChanges
        ? t('pages.settings.savedRebuild')
        : props.page.status === 'published' ? t('pages.settings.savedNextPublish') : undefined,
      color: 'success'
    })
  } catch (error) {
    const api = apiErrorOf(error)
    const fieldErrors = apiFormErrors(error)
    if (api?.code === 'CONFLICT') form.value?.setErrors([{ name: 'slug', message: api.message }])
    else if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('pages.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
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
    <UFormField :label="t('pages.fields.title')" name="title" required>
      <UInput v-model="state.title" class="w-full" />
    </UFormField>
    <UFormField :label="t('pages.fields.slug')" name="slug" :help="t('pages.settings.slugHelp')">
      <UInput v-model="state.slug" class="w-full">
        <template #leading>
          <span class="text-muted">/</span>
        </template>
      </UInput>
    </UFormField>

    <USeparator :label="t('pages.settings.seo')" />

    <UFormField :label="t('pages.fields.seoTitle')" name="seo.title" :help="t('pages.settings.seoTitleHelp')">
      <UInput v-model="state.seo.title" class="w-full" />
    </UFormField>
    <UFormField :label="t('pages.fields.metaDescription')" name="seo.description">
      <UTextarea v-model="state.seo.description" :rows="3" class="w-full" />
    </UFormField>
    <UFormField :label="t('pages.fields.socialImage')" name="seo.image" :help="t('pages.settings.socialImageHelp')">
      <FieldImage v-model="state.seo.image" :field="{ kind: 'image', name: 'image', label: t('pages.fields.socialImage'), aspectRatio: '1200/630' }" />
    </UFormField>
    <UFormField :label="t('pages.fields.noindex')" name="seo.noindex">
      <USwitch v-model="state.seo.noindex" />
    </UFormField>

    <UButton
      type="submit"
      :label="t('pages.settings.save')"
      class="w-fit"
      :loading="saving"
    />
  </UForm>
</template>
