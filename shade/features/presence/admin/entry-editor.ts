import EntryPresence from './components/EntryPresence.vue'
import EntrySavedElsewhere from './components/EntrySavedElsewhere.vue'
import { useEntryPresence } from './composables/useEntryPresence.ts'

// Who else has the entry open, in the entry editor (EntryEditorPart, apps/admin/app/utils/entry-editor-parts.ts): their
// initials in the header, and a notice with Reload as soon as one of them saves.
export default defineEntryEditorParts([{
  setup: (editor) => {
    const presence = useEntryPresence(editor.collection.slug, computed(() => editor.entryId))
    // What another member saved is in the version shown now, or this one was saved on top of it.
    watch(() => editor.shown, () => presence.dismissSaved())
    return presence
  },
  header: EntryPresence,
  body: EntrySavedElsewhere
}])
