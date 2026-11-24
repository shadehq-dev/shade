import type { ServiceContext } from '../../../kernel/context.ts'

/*
 * What entries asks of the parts above it, without importing them (decision 0004): they register here at load.
 * Where linked entries live (content-delivery): which collections have public addresses, so their entries can be linked, and
 * the paths of linked entries for entries' public reads. Until content delivery registers, nothing can be linked and links
 * resolve to nothing, as on an instance without a site.
 */

export interface EntryLinks {
  /** Whether entries of `collection` have public addresses (pages; collections with an item template). */
  linkable: (collection: string) => boolean
  /** The public path of each linked entry in a language, by id; entries that are not public there are left out. */
  paths: (ctx: ServiceContext, links: readonly { collection: string, id: string }[], locale?: string) => Promise<Map<string, string>>
}

let links: EntryLinks = { linkable: () => false, paths: async () => new Map() }

/** Content delivery registers which entries can be linked and how their public paths are found. */
export function setEntryLinks(registered: EntryLinks): void {
  links = registered
}

export const entryLinks = (): EntryLinks => links
