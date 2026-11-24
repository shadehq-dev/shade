// Entries' front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { setEntryLinks, type EntryLinks } from './outside.ts'
export { registerSaveCheck, type SaveCheck } from './save-checks.ts'
export type { FieldCheck, FieldCheckContext, FieldCheckResult, FieldChecks } from './field-checks.ts'
export { registerPublishCheck, type Prechecked, type PublishCheck, type PublishPrecheck } from './publish-checks.ts'
export { createEntry, deleteEntry, getEntry, getEntryVersion, getPublicEntry, getSingleton, listEntries, listEntryVersions, listPublicEntries, listPublishedSummaries, lockLatestVersion, precheckPublish, publishEntry, publishEntryPrechecked, restoreEntryVersion, saveEntry, uncheckedEntries, unpublishEntry } from './collections.ts'
export { column, resolveModel } from './model.ts'
export { writtenByAi } from './ai-versions.ts'
// Core previews (C14): a version, a draft too, in the published shape, for content delivery's preview read.
export { previewEntryVersion } from './published.ts'
// The OpenAPI document a read token gets (KA17): every public collection's published entry.
export { publicCollectionSchemas } from './published.ts'
export { entryBriefs, type EntryBrief } from './briefs.ts'
export { recentEntries, type RecentEntry } from './recent.ts'
export { titleOf } from './title.ts'
// The reason a change of an entry gives a rebuild, and what its events store (decision 0051).
export { rebuildReason } from './announce.ts'
export type { EntryEventData } from './events.ts'
export { applyTranslation } from './translations.ts'
export type { Model } from './model.ts'
export { entryIdsPage, readSearchSource, type EntrySearchSource, type SearchVersion } from './searching.ts'
export { registerEntrySearch, type EntrySearchRequest, type EntrySearcher } from './search-registry.ts'
// What an instance's export reads of each collection (decision 0003 point 11).
export { collectionSchemaOf, exportEntriesPage, type ExportedEntry } from './export-rows.ts'
// The versions something waits to publish (E4 point 2): core's parts register theirs, plugins through `keptVersions`.
export { versionsAwaitingPublish, type KeptVersions } from './waiting.ts'
// Publishing several entries at once, all or nothing (E4 point 1), and what a caller's own transaction needs for it.
export { publishMany, type PublishManyItem, type PublishManyOptions } from './publish-many.ts'
export { deferredContext } from './deferred.ts'
export { reasonOf } from './failure-reason.ts'
// Entry limits of custom roles (decision 0006 point 17): for what other parts do to one entry.
export { assertMayChangeEntry } from './entry-groups.ts'
// The trash (decision 0005 point 14): each entry's mark, for the Trash screen and retention's `trash` kind (`features/trash`).
export { limitedTrashedEntries, purgeEntry, purgeExpiredEntries, restoreEntry, trashedEntries, type TrashedEntry } from './trash.ts'
// Who else has an entry open (`features/presence`): whether the reader may have it open, and who saved it last.
export { entryLastSave } from './last-save.ts'
// For a plugin's own reads of its collections' tables: what is in the trash is left out, or named.
export { notInTrash, trashedIds as trashedEntryIds } from './entry-rows.ts'
// Loading a content export's entries (decision 0003 point 11.12).
export { importEntryContent, importEntryShell } from './import-rows.ts'
// What a plugin that imports entries from a file needs beyond saving them (decision 0005 point 15; the import plugin).
export { entryTitle, fieldFromText, fieldToText, findEntriesBySlug, getEntryText, roomForEntries } from './import-support.ts'
