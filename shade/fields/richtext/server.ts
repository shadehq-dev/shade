import { findEntryLinks, findMediaReferences } from '../references.ts'
import type { ServerFieldType } from '../server-types.ts'

const under = (path: string, location: string) => (location ? `${path}.${location}` : path)

/**
 * Rich text is a JSON document in one jsonb column: the entries and media library items it links to are references
 * wherever they stand in the document (`{ kind: 'entry', collection, id }` marks and `mediaId`s).
 */
export const richtextServer: ServerFieldType = {
  references: (_field, value, path, found) => {
    for (const ref of findMediaReferences(value)) found.media.push({ id: ref.mediaId, path: under(path, ref.location), image: false })
    for (const link of findEntryLinks(value)) found.links.push({ collection: link.collection, id: link.id, path: under(path, link.location) })
  },
  referrer: () => ({ json: true })
}
