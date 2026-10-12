<script setup lang="ts">
import type { EditorToolbarItem } from '@nuxt/ui'
import type { FieldOf, RichTextFeature } from '../../../features/entries/shared/fields'
import type { RichTextValue } from '../../../features/entries/shared/values'

/**
 * Rich text editor (TipTap JSON in/out) on Nuxt UI's `UEditor`, with a toolbar limited to `field.features`
 * (default: bold, italic, link, lists; `heading` gives levels 2 to 4, the levels the site renders). Emits the JSON
 * document on change, debounced. The site renders rich text through a whitelist, so pasted formatting outside the
 * features is harmless.
 */
const props = defineProps<{ field: FieldOf<'richtext'>, path?: string }>()
const model = defineModel<RichTextValue | null>()
const { t } = useI18n()

const DEFAULT_FEATURES: readonly RichTextFeature[] = ['bold', 'italic', 'link', 'bulletList', 'orderedList']
const features = computed(() => new Set(props.field.features ?? DEFAULT_FEATURES))

// A function so the aria-labels follow the admin language.
const toolbarItems = (): Record<RichTextFeature, EditorToolbarItem | EditorToolbarItem[]> => ({
  bold: { 'kind': 'mark', 'mark': 'bold', 'icon': 'i-lucide-bold', 'aria-label': t('app.fields.richText.bold') },
  italic: { 'kind': 'mark', 'mark': 'italic', 'icon': 'i-lucide-italic', 'aria-label': t('app.fields.richText.italic') },
  underline: { 'kind': 'mark', 'mark': 'underline', 'icon': 'i-lucide-underline', 'aria-label': t('app.fields.richText.underline') },
  code: { 'kind': 'mark', 'mark': 'code', 'icon': 'i-lucide-code', 'aria-label': t('app.fields.richText.code') },
  heading: ([2, 3, 4] as const).map(level => ({ 'kind': 'heading', level, 'icon': `i-lucide-heading-${level}`, 'aria-label': t('app.fields.richText.headingLevel', { level }) }) as EditorToolbarItem),
  bulletList: { 'kind': 'bulletList', 'icon': 'i-lucide-list', 'aria-label': t('app.fields.richText.bulletList') },
  orderedList: { 'kind': 'orderedList', 'icon': 'i-lucide-list-ordered', 'aria-label': t('app.fields.richText.orderedList') },
  blockquote: { 'kind': 'blockquote', 'icon': 'i-lucide-text-quote', 'aria-label': t('app.fields.richText.blockquote') },
  link: { 'kind': 'link', 'icon': 'i-lucide-link', 'aria-label': t('app.fields.richText.link') }
})
const items = computed(() => {
  const all = toolbarItems()
  return (Object.keys(all) as RichTextFeature[]).filter(feature => features.value.has(feature)).flatMap(feature => all[feature])
})

// Local copy for the editor; changes go out debounced so typing does not re-render the whole form per key.
const local = ref<RichTextValue>(model.value ?? { type: 'doc', content: [] })
watch(model, (value) => {
  if (value && JSON.stringify(value) !== JSON.stringify(local.value)) local.value = value
})
const emitDebounced = useDebounceFn((value: RichTextValue) => {
  model.value = value
}, 300)
function onUpdate(value: unknown) {
  local.value = value as RichTextValue
  void emitDebounced(local.value)
}
</script>

<template>
  <div class="rounded-md ring ring-default">
    <UEditor
      v-slot="{ editor }"
      :model-value="local"
      content-type="json"
      :image="false"
      :mention="false"
      class="min-h-28"
      :ui="{ base: 'px-3 py-2' }"
      @update:model-value="onUpdate"
    >
      <UEditorToolbar :editor="editor" :items="items" class="border-b border-default px-1 py-1" />
    </UEditor>
  </div>
</template>
