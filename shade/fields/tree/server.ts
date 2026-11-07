import { attributeSpec, emptyTree } from '@shadestack/tree'
import { findEntryLinks, findMediaReferences, walkJson } from '../references'
import { IMAGES } from '../image/server'
import type { ServerFieldType } from '../server-types'

/** The types each element attribute holding a media library file takes, by its location in the tree. */
function attributeAccepts(tree: unknown): Map<string, readonly string[]> {
  const accepts = new Map<string, readonly string[]>()
  walkJson(tree, (record, at) => {
    if (record.type !== 'element' || typeof record.tag !== 'string' || !record.attributes || typeof record.attributes !== 'object') return
    for (const name of Object.keys(record.attributes)) {
      const spec = attributeSpec(record.tag, name)
      const accept = spec?.kind === 'image' ? IMAGES : spec?.kind === 'media' ? spec.accept : null
      if (accept) accepts.set(`${at ? `${at}.` : ''}attributes.${name}.value`, accept)
    }
  })
  return accepts
}

/**
 * A node tree in one jsonb column (decision 0014), stored as `validateTree` gave it back. References are found
 * anywhere in it: a media library file (`{ mediaId }`) and links to entries, at their places in the tree
 * (`nodes.0.children.1.attributes.src.value`). A file must be of the type its place takes: an image for an image's
 * `src`, a video's `poster` and a component's image property, a video for a video's `src`, audio for an audio's,
 * either for a `source`, WebVTT for a `track` (the attribute's spec, `@shadestack/tree`'s `html.ts`). An image's alt
 * text is the element's own attribute, which the accessibility check reads at publish (decision 0016), not the media
 * library's.
 */
export const treeServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop()]: value ?? emptyTree() }),
  fromColumns: (_field, row, { prop }) => row[prop()] ?? emptyTree(),
  references: (_field, stored, path, found) => {
    const accepts = attributeAccepts(stored)
    for (const ref of findMediaReferences(stored)) found.media.push({ id: ref.mediaId, path: `${path}.${ref.location}`, image: false, accept: accepts.get(ref.location) ?? IMAGES })
    for (const link of findEntryLinks(stored)) found.links.push({ collection: link.collection, id: link.id, path: `${path}.${link.location}` })
  },
  referrer: () => ({ json: true })
}
