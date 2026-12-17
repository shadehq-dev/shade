import EntryPreviewButton from './components/EntryPreviewButton.vue'

// Core previews in the entry editor (EntryEditorPart, apps/admin/app/utils/entry-editor-parts.ts): Preview next
// to Publish.
export default defineEntryEditorParts([{ actions: EntryPreviewButton }])
