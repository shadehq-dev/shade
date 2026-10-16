import type { ValidationIssue } from '../../../platform/common'
import type { DbOrTx } from '../../../platform/db'

/*
 * What entries asks of the parts above it, without importing them (decision 0048): they register here at load.
 * - Where a page lives (publishing): the public path of linked pages, for entries' public reads. Until publishing
 *   registers, links resolve to nothing, as on an instance without pages.
 * - Data blocks (data): the fields of a data source's items, and the issues of data blocks, for validating blocks
 *   fields. Until data registers, every source is unknown.
 */

export type PagePaths = (db: DbOrTx, pageIds: string[], locale?: string) => Promise<Map<string, string>>

export interface DataBlockChecks {
  /** The item fields of a data source, or undefined when it doesn't exist. */
  sourceFields(source: string): readonly { name: string, kind: string }[] | undefined
  /** Problems with the data blocks in a validated block tree, at `base`. */
  issues(tree: readonly { type: string }[], base: string): ValidationIssue[]
}

let pagePaths: PagePaths = async () => new Map()
let dataBlocks: DataBlockChecks = { sourceFields: () => undefined, issues: () => [] }

/** Publishing registers how linked pages' public paths are found. */
export function setPagePaths(resolve: PagePaths): void {
  pagePaths = resolve
}

/** Data registers how data blocks are checked. */
export function setDataBlockChecks(checks: DataBlockChecks): void {
  dataBlocks = checks
}

export const publicPagePaths: PagePaths = (db, pageIds, locale) => pagePaths(db, pageIds, locale)
export const dataBlockChecks = (): DataBlockChecks => dataBlocks
