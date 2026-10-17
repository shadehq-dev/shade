// Entries' front door for other parts' server code (decision 0048). Grows as parts move off its internals.
export { setDataBlockChecks, setEntryLinks, type DataBlockChecks, type EntryLinks } from './outside'
export { registerSaveCheck, type SaveCheck } from './save-checks'
export { registerPublishCheck, type PublishCheck } from './publish-checks'
export { forms, pages, pagesVersions, pagesVersionsLocales } from './collections.generated.sql'
