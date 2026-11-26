<script setup lang="ts">
/**
 * In the entry editor (`entry-editor.ts`): another team member saved the entry this editor has open (decision 0010
 * point 24), by name when the API knows it, with Reload, before a save of this editor would meet the conflict.
 */
const props = defineProps<{ editor: EntryEditorContext, state: { savedBy: string | null | undefined } }>()
const { t } = useI18n()
</script>

<template>
  <ChangedMeanwhileAlert
    v-if="state.savedBy !== undefined"
    test-id="entry-saved-elsewhere"
    :title="state.savedBy ? t('presence.savedBy', { name: state.savedBy }) : t('presence.savedBySomeone')"
    :description="t('presence.savedDescription')"
    @reload="props.editor.reload()"
  />
</template>
