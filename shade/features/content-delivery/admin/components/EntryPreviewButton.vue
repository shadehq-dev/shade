<script setup lang="ts">
/**
 * Preview in the entry editor (`entry-editor.ts`): for a saved entry of a collection with drafts and a public API, to
 * a team member who may read content; what was typed is saved first.
 */
const props = defineProps<{ editor: EntryEditorContext, state: object }>()
const can = useCan()
const shown = computed(() => props.editor.collection.drafts !== false && !!props.editor.collection.publicApi && !!props.editor.entryId && can('content.read'))
</script>

<template>
  <PreviewButton
    v-if="shown && editor.entryId"
    :target="{ collection: editor.collection.slug, id: editor.entryId, locale: editor.language }"
    :save="editor.save"
  />
</template>
