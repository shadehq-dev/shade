import * as z from 'zod'
import { Id } from '../../../platform/common'

/**
 * Link target used by link fields, navigation and blocks.
 * - `entry`: an entry of a collection with public addresses (a page, a post's item page; cleanup step 4), by collection
 *   and id. It survives slug changes (resolved at render time) and holds no foreign key: a link whose entry is gone
 *   or not public renders as plain text, and the reference checks report it when saving.
 * - `url`: external, relative, anchor, mailto: and tel: targets. `javascript:` and other schemes are rejected.
 */
export const LinkValue = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('entry'),
    /** The collection's slug: `pages`, `posts`. */
    collection: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(64),
    id: Id,
    /** Optional fragment without `#`, e.g. `pricing`. */
    anchor: z.string().regex(/^[A-Za-z][\w-]*$/).optional(),
    newTab: z.boolean().default(false)
  }),
  z.object({
    kind: z.literal('url'),
    url: z.string().max(2000).regex(/^(https?:\/\/|mailto:|tel:|\/|#)/i, 'Must start with http(s)://, /, #, mailto: or tel:'),
    newTab: z.boolean().default(false)
  })
])
export type LinkValue = z.infer<typeof LinkValue>

/** Reference to a media item. Alt text, dimensions and focal point live on the media record. */
export const ImageValue = z.object({
  mediaId: Id
})
export type ImageValue = z.infer<typeof ImageValue>

/**
 * TipTap/ProseMirror document JSON. Deliberately loose: the editor owns the node structure, and the site's rich
 * text rendering whitelists node and mark types instead of trusting this shape.
 */
export const RichTextValue = z.looseObject({
  type: z.literal('doc'),
  content: z.array(z.looseObject({ type: z.string() })).default([])
})
export type RichTextValue = z.infer<typeof RichTextValue>

export const EMPTY_RICH_TEXT: RichTextValue = { type: 'doc', content: [] }
