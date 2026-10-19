<script setup lang="ts">
import type { FormSubmitEvent } from '@nuxt/ui'
import { UpdatePageMetaInput, type Page, type PageWithDraft } from '../../shared/pages'

/**
 * Title, slug and SEO for a page, and whether it is an item template (decision 0013): built once per item of a
 * collection with item pages, at `/<address>/<item slug>`. Saved as its own version (pending content is saved
 * first and the editor reloads after); when the page is live without other pending changes the change goes live
 * at once, otherwise with the next publish.
 * In another language (decision 0015) only the text of these fields is edited, and it saves with the content.
 */
const props = defineProps<{ page: PageWithDraft }>()
const emit = defineEmits<{ saved: [page: Page] }>()

const { t } = useI18n()
const can = useCan()
const toast = useToast()
const confirm = useConfirm()
const form = useTemplateRef('form')
const saving = ref(false)
const editor = useEditor()
const { languages, nameOf } = useLanguages()
const language = computed(() => editor.state.value.language)
const text = computed(() => editor.state.value.text ?? {})
const seoText = computed(() => (text.value.seo ?? {}) as Record<string, unknown>)
const untranslated = (path: string) => editor.state.value.missing.has(path)

const { sources, load: loadSources } = useDataSources()
void loadSources().catch(() => null)
const templateOptions = computed(() => [
  { label: t('pages.settings.template.none'), value: '' },
  ...(sources.value ?? []).filter(source => source.itemPages).map(source => ({ label: source.label, value: source.name.slice('collection:'.length) }))
])

const initial = () => ({
  title: props.page.title,
  slug: props.page.slug,
  seo: { ...props.page.seo },
  template: props.page.template ? { ...props.page.template } : null
})
const state = reactive(initial())
const templateCollection = computed({
  get: () => state.template?.collection ?? '',
  set: (collection: string) => {
    state.template = collection ? { collection, path: state.template?.path ?? '' } : null
  }
})
watch(() => props.page, () => Object.assign(state, initial()))
/** An emptied canonical URL is sent as `null`, which clears it (leaving it out would keep the old one). */
function setCanonical(value: string) {
  (state.seo as { canonical?: string | null }).canonical = value || null
}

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
    if (editor.state.value.dirty) await editor.save()
    const page = await $fetch<Page>(`/api/pages/${props.page.id}`, { method: 'PATCH', body: { ...event.data, template: state.template } })
    emit('saved', page)
    // The settings are a new version: continue from it (and from the template's bindings).
    await editor.reload()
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
    if (api?.code === 'CONFLICT') form.value?.setErrors([{ name: state.template && api.message.includes('template') ? 'template.collection' : 'slug', message: api.message }])
    else if (fieldErrors.length) form.value?.setErrors(fieldErrors)
    else toast.add({ title: t('pages.settings.saveFailed'), description: apiErrorMessage(error), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="language" class="flex flex-col gap-4" data-testid="page-text-language">
    <p class="text-sm font-medium">
      {{ t('pages.editor.languageText.title', { language: nameOf(language) }) }}
    </p>
    <p class="text-xs text-muted">
      {{ t('pages.editor.languageText.help', { language: nameOf(languages?.default ?? '') }) }}
    </p>
    <UFormField :label="t('pages.fields.title')" :hint="untranslated('title') ? t('app.fields.notTranslated', { language: nameOf(languages?.default ?? '') }) : undefined">
      <UInput :model-value="String(text.title ?? '')" class="w-full" @update:model-value="editor.updateText({ title: $event })" />
    </UFormField>
    <UFormField :label="t('pages.fields.slug')" :hint="untranslated('slug') ? t('app.fields.notTranslated', { language: nameOf(languages?.default ?? '') }) : undefined">
      <UInput :model-value="String(text.slug ?? '')" class="w-full" @update:model-value="editor.updateText({ slug: $event })">
        <template #leading>
          <span class="text-muted">/{{ language }}/</span>
        </template>
      </UInput>
    </UFormField>
    <!-- An item template's items live at a translated address too (`itemPath`, decision 0015). -->
    <UFormField
      v-if="page.template"
      :label="t('pages.settings.template.path')"
      :hint="untranslated('itemPath') ? t('app.fields.notTranslated', { language: nameOf(languages?.default ?? '') }) : undefined"
    >
      <UInput :model-value="String(text.itemPath ?? '')" class="w-full" @update:model-value="editor.updateText({ itemPath: $event })">
        <template #leading>
          <span class="text-muted">/{{ language }}/</span>
        </template>
      </UInput>
    </UFormField>
    <UFormField :label="t('pages.fields.seoTitle')" :hint="untranslated('seo.title') ? t('app.fields.notTranslated', { language: nameOf(languages?.default ?? '') }) : undefined">
      <UInput :model-value="String(seoText.title ?? '')" class="w-full" @update:model-value="editor.updateText({ seo: { ...seoText, title: $event } })" />
    </UFormField>
    <UFormField :label="t('pages.fields.metaDescription')" :hint="untranslated('seo.description') ? t('app.fields.notTranslated', { language: nameOf(languages?.default ?? '') }) : undefined">
      <UTextarea
        :model-value="String(seoText.description ?? '')"
        :rows="3"
        class="w-full"
        @update:model-value="editor.updateText({ seo: { ...seoText, description: $event } })"
      />
    </UFormField>
  </div>
  <UForm
    v-else
    ref="form"
    :validate-on="['input', 'change']"
    :schema="UpdatePageMetaInput"
    :state="state"
    :disabled="!can('collections.pages.update')"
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
    <UFormField :label="t('pages.fields.canonical')" name="seo.canonical" :help="t('pages.settings.canonicalHelp')">
      <UInput
        :model-value="state.seo.canonical ?? ''"
        type="url"
        placeholder="https://…"
        class="w-full"
        @update:model-value="setCanonical(String($event))"
      />
    </UFormField>

    <USeparator :label="t('pages.settings.template.title')" />

    <UFormField :label="t('pages.settings.template.collection')" name="template.collection" :help="t('pages.settings.template.help')">
      <USelect
        v-model="templateCollection"
        :items="templateOptions"
        value-key="value"
        class="w-full"
      />
    </UFormField>
    <UFormField
      v-if="state.template"
      :label="t('pages.settings.template.path')"
      name="template.path"
      :help="t('pages.settings.template.pathHelp', { example: `/${state.template.path || '…'}/…` })"
      required
    >
      <UInput v-model="state.template.path" class="w-full">
        <template #leading>
          <span class="text-muted">/</span>
        </template>
      </UInput>
    </UFormField>

    <UButton
      type="submit"
      :label="t('pages.settings.save')"
      class="w-fit"
      :loading="saving"
    />
  </UForm>
</template>
