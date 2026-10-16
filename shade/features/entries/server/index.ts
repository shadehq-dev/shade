// Entries' front door for other parts' server code (decision 0048). Grows as parts move off its internals.
export { setDataBlockChecks, setPagePaths, type DataBlockChecks, type PagePaths } from './outside'
export { registerSaveCheck, type SaveCheck } from './save-checks'
