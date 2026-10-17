import * as z from 'zod'
import { Id, Timestamp } from '../../../platform/common'

/** Payload inside a signed preview token. */
export const PreviewTokenPayload = z.object({
  pageId: Id,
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
