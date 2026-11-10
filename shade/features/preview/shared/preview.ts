import * as z from 'zod'
import { Id, Timestamp } from '../../../kernel/common.ts'

/**
 * Payload inside a signed preview token (decision 0013): the plugin that issued it, the record it previews
 * (`subject`: a page's id), the version, the language. Only the issuing plugin reads a token back.
 */
export const PreviewTokenPayload = z.object({
  /** The plugin that issued the token; another plugin's code never reads it (`readPreviewToken`). */
  plugin: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(64),
  /** What it previews, in the issuing plugin's terms: a page's id. */
  subject: z.string().min(1).max(200),
  versionId: Id,
  /** Language to preview; missing for the default language. Hidden languages can be previewed. */
  locale: z.string().max(10).optional(),
  /** Expiry, seconds since epoch. */
  exp: z.number().int()
})
export type PreviewTokenPayload = z.infer<typeof PreviewTokenPayload>

export const PreviewLink = z.object({
  token: z.string(),
  /** `${previewUrl}/preview?token=…` */
  url: z.url(),
  expiresAt: Timestamp
})
export type PreviewLink = z.infer<typeof PreviewLink>
