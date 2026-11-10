import { findEntryLinks, findMediaReferences } from '../references.ts'
import type { ServerFieldType } from '../server-types.ts'

const under = (path: string, location: string) => (location ? `${path}.${location}` : path)

/**
 * A json field's value in one jsonb column, as its check gave it back. References are found anywhere in it: a media
 * library file (`{ mediaId }`, of any type: only its check knows what each place takes) and links to entries
 * (`{ kind: 'entry', collection, id }`), at their places in the value (`sections.0.image`).
 */
export const jsonServer: ServerFieldType = {
  references: (_field, stored, path, found) => {
    for (const ref of findMediaReferences(stored)) found.media.push({ id: ref.mediaId, path: under(path, ref.location), image: false })
    for (const link of findEntryLinks(stored)) found.links.push({ collection: link.collection, id: link.id, path: under(path, link.location) })
  },
  referrer: () => ({ json: true })
}
