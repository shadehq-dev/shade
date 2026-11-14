/*
 * The search's front door (decision 0005 point 12): the index of entries, kept by jobs after a change, searched by the entries'
 * lists and by the content API.
 */
import './kept-data.ts'
import './jobs.ts'
import './query.ts'

export { searchPublished } from './query.ts'
export { fingerprintOf, indexEntry, rebuildPage, REBUILD_PAGE } from './indexer.ts'
export { indexQueue, queueRebuilds, rebuildQueue } from './jobs.ts'
export { rebuildSearchIndex, searchRebuildStatus } from './rebuild.ts'
export type { SearchPart } from './search.sql.ts'
export { hasSearchText, searchTextTask, type SearchText } from './search-text.ts'
