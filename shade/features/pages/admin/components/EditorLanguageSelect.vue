<script setup lang="ts">
/**
 * Which language the page editor shows and edits (decision 0015), when the site has more than one; hidden languages
 * are marked. It sits above the preview, not in the top bar, which has no room for it at 1280 px.
 */
const editor = useEditor()
const { t } = useI18n()
const { languages, load: loadLanguages, nameOf } = useLanguages()
await loadLanguages().catch(() => null)
const items = computed(() => {
  const site = languages.value
  if (!site?.others.length) return []
  return [
    { label: nameOf(site.default), value: site.default },
    ...site.others.map(other => ({ label: other.visible ? nameOf(other.code) : t('entries.edit.hiddenLanguage', { language: nameOf(other.code) }), value: other.code }))
  ]
})
</script>

<template>
  <USelect
    v-if="items.length"
    :model-value="editor.state.value.language ?? languages?.default"
    :items="items"
    icon="i-lucide-languages"
    size="sm"
    :aria-label="t('entries.edit.language')"
    class="w-full max-w-36"
    @update:model-value="editor.setLanguage($event === languages?.default ? null : String($event))"
  />
</template>
