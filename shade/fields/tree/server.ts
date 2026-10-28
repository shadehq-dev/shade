import { emptyTree } from '@shadestack/tree'
import { findEntryLinks, findMediaReferences } from '../blocks/server'
import { IMAGES } from '../image/server'
import type { ServerFieldType } from '../server-types'

/**
 * A node tree in one jsonb column (decision 0014), stored as `validateTree` gave it back. References are found
 * anywhere in it: an image's `src` (`{ mediaId }`) and links to entries, at their places in the tree
 * (`nodes.0.children.1.attributes.src.value`). An image must be an image; its alt text is the element's own
 * attribute, which the accessibility check reads at publish (decision 0016), not the media library's.
 */
export const treeServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? emptyTree() }),
  fromColumns: (_field, row, { prop }) => row[prop()] ?? emptyTree(),
  references: (_field, stored, path, found) => {
    for (const ref of findMediaReferences(stored)) found.media.push({ id: ref.mediaId, path: `${path}.${ref.location}`, image: false, accept: IMAGES })
    for (const link of findEntryLinks(stored)) found.links.push({ collection: link.collection, id: link.id, path: `${path}.${link.location}` })
  },
  referrer: () => ({ json: true })
}
