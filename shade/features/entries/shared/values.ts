import * as z from 'zod'
import { Id } from '../../../platform/common'

/**
 * Link target used by link fields and navigation.
 * `page` links survive slug changes (resolved at render time); `url` covers external,
 * relative, anchor, mailto: and tel: targets. `javascript:` and other schemes are rejected.
 */
export const LinkValue = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('page'),
    pageId: Id,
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
