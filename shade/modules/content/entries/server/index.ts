// Entries' front door for other parts' server code (decision 0003). Grows as parts move off its internals.
export { setEntryLinks } from './outside.ts'
export { type SaveCheck } from './save-checks.ts'
export type { FieldCheck, FieldCheckContext, FieldCheckResult, FieldChecks } from './field-checks.ts'
export { type PublishCheck, type PublishPrecheck } from './publish-checks.ts'
export { createEntry, deleteEntry, getEntry, getEntryReferrers, getEntryVersion, getPublicEntry, getSingleton, listEntries, listEntryVersions, listPublicEntries, listPublishedSummaries, lockLatestVersion, publishEntry, restoreEntryVersion, saveEntry, uncheckedEntries, unpublishEntry } from './collections.ts'
export { column, resolveModel } from './model.ts'
export { aiVersionsIn, aiVersionWithPrevious, writtenByAi, type AiVersionRow } from './ai-versions.ts'
// Core previews (C14): a version, a draft too, in the published shape, for content delivery's preview read.
export { previewEntryVersion } from './published.ts'
// The OpenAPI document a read token gets (KA17): every public collection's published entry.
export { recentEntries } from './recent.ts'
export { titleOf } from './title.ts'
// The reason a change of an entry gives a rebuild, and what its events store (decision 0014).
export { rebuildReason } from './announce.ts'
export type { EntryEventData } from './events.ts'
export type { Model } from './model.ts'
export { entryIdsPage, readSearchSource, type SearchVersion } from './searching.ts'
export { registerEntrySearch, type EntrySearchRequest } from './search-registry.ts'
// What an instance's export reads of each collection (decision 0007 point 11).
export { collectionSchemaOf, exportEntriesPage, type ExportedEntry } from './export-rows.ts'
// What an instance's export writes of each registered entity, from its declaration (RS5d): the row's fields in
// declaration order, a reference by id (`entityDataOf`), and back to columns on the import (`entityColumnsOf`).
export { entityColumnsOf, entityDataOf } from './entities.ts'
// The generated record service of a record entity (RS5b), for a module to declare its own entity with (RS5i): the
// service to register (`registerEntityService`), and the dispatchers the API's generated routes serve.
export { entityServiceOf, listEntityRecords, getEntityRecord, createEntityRecord, patchEntityRecord, deleteEntityRecord, descriptorEntityRecord, recordService, registerEntityService, unregisterEntityServices, registeredEntities } from './entities.ts'
// The versions something waits to publish (E4 point 2): core's parts register theirs, modules through `keptVersions`.
export { versionsAwaitingPublish, type KeptVersions } from './waiting.ts'
// Publishing several entries at once, all or nothing (E4 point 1), and what a caller's own transaction needs for it.
export { publishMany, type PublishManyItem, type PublishManyOptions } from './publish-many.ts'
// Entry limits of custom roles (decision 0010 point 19): for what other parts do to one entry.
export { assertMayChangeEntry } from './entry-groups.ts'
// The trash (decision 0008 point 14): each entry's mark, for the Trash screen and retention's `trash` kind (`features/trash`).
export { limitedTrashedEntries, purgeEntry, purgeExpiredEntries, trashedEntries } from './trash.ts'
// Who else has an entry open (`features/presence`): whether the reader may have it open, and who saved it last.
export { entryLastSave } from './last-save.ts'
// For a module's own reads of its collections' tables: what is in the trash is left out, or named.
export { notInTrash, trashedEntryIds } from './entry-rows.ts'
// Loading a content export's entries (decision 0007 point 11.12).
export { importEntryContent, importEntryShell } from './import-rows.ts'
// What a module that imports entries from a file needs beyond saving them (decision 0008 point 15; the import module).
export { entryTitle, fieldFromText, fieldToText, findEntriesBySlug, getEntryText, roomForEntries } from './import-support.ts'

// The data sources registry (RS9d): the manifest part `allowedSources` and the modules' sources for a CSP.
export { moduleContentSources } from './content-sources.ts'
