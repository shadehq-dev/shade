<script setup lang="ts">
/** The language being edited, when the site has more than one (decision 0015); hidden ones are marked. */
const editor = useEditor()
const { t } = useI18n()
const { languages, load: loadLanguages, nameOf } = useLanguages()
await loadLanguages().catch(() => null)

const languageItems = computed(() => {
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
    v-if="languageItems.length"
    :model-value="editor.state.value.language ?? languages?.default"
    :items="languageItems"
    icon="i-lucide-languages"
    :aria-label="t('entries.edit.language')"
    class="w-28"
    @update:model-value="editor.setLanguage($event === languages?.default ? null : String($event))"
  />
</template>
