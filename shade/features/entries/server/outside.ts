import type { FormInfo, NodeTree, TypeEnvironment } from '@shadestack/tree'
import type { DbOrTx } from '../../../kernel/db'
import type { ValidationIssue } from '../../../kernel/common'
import type { ServiceContext } from '../../../kernel/context'
import type { FieldDescriptor } from '../shared'

/*
 * What entries asks of the parts above it, without importing them (decision 0004): they register here at load.
 * - Where linked entries live (publishing): which collections have public addresses, so their entries can be
 *   linked, and the paths of linked entries for entries' public reads. Until publishing registers, nothing can be
 *   linked and links resolve to nothing, as on an instance without a site.
 * - Data blocks (data): the fields of a data source's items, and the issues of data blocks, for validating blocks
 *   fields; what a tree field's bindings may read. Until data registers, every source is unknown and bindings read
 *   nothing.
 * - Forms (forms): what the published forms a tree's `sendForm` actions name take (editor plan C5c). Until forms
 *   registers, there are none, and every `sendForm` is refused.
 */

export interface EntryLinks {
  /** Whether entries of `collection` have public addresses (pages; collections with an item template). */
  linkable: (collection: string) => boolean
  /** The public path of each linked entry in a language, by id; entries that are not public there are left out. */
  paths: (ctx: ServiceContext, links: readonly { collection: string, id: string }[], locale?: string) => Promise<Map<string, string>>
}

export interface DataBlockChecks {
  /** The item fields of a data source, or undefined when it doesn't exist. */
  sourceFields(source: string): readonly { name: string, kind: string }[] | undefined
  /** Problems with the data blocks in a validated block tree (the block view), at `base`. */
  issues(tree: readonly { type: string }[], base: string): ValidationIssue[]
  /**
   * Problems with the Each nodes of a node tree that loop over a data source written in the tree (decision 0014:
   * loops over core's data sources are Each nodes): a source that doesn't exist, parameters it refuses. At `base`.
   */
  eachIssues(tree: NodeTree, base: string): ValidationIssue[]
  /**
   * What a tree field's bindings may read in an entry with these fields: its own fields (or, in an item template, the
   * item of `itemSource`), the site, the sources' items.
   */
  treeTypes(fields: readonly FieldDescriptor[], itemSource?: string): TypeEnvironment
}

/** What the published forms the `sendForm` actions anywhere in `value` name take, as `validateTree`'s `forms`. */
export type TreeForms = (db: DbOrTx, value: unknown) => Promise<(id: string) => FormInfo | undefined>

let links: EntryLinks = { linkable: () => false, paths: async () => new Map() }
let dataBlocks: DataBlockChecks = { sourceFields: () => undefined, issues: () => [], eachIssues: () => [], treeTypes: () => ({}) }
let forms: TreeForms = async () => () => undefined

/** Publishing registers which entries can be linked and how their public paths are found. */
export function setEntryLinks(registered: EntryLinks): void {
  links = registered
}

/** Data registers how data blocks are checked. */
export function setDataBlockChecks(checks: DataBlockChecks): void {
  dataBlocks = checks
}

/** Forms registers what its published forms take. */
export function setTreeForms(registered: TreeForms): void {
  forms = registered
}

export const entryLinks = (): EntryLinks => links
export const treeForms = (): TreeForms => forms
export const dataBlockChecks = (): DataBlockChecks => dataBlocks
