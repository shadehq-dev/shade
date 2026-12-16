import * as z from 'zod'
import { Id, Timestamp } from '../../../../kernel/common.ts'

/**
 * Payload inside a signed preview token (decision 0012): the module that issued it, the record it previews
 * (`subject`: a page's id), the version, the language. Only the issuing module reads a token back.
 */
export const PreviewTokenPayload = z.object({
  /** The module that issued the token; another module's code never reads it (`readPreviewToken`). */
  plugin: z.string().regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/).max(64),
  /** What it previews, in the issuing module's terms: a page's id. */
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

/**
 * What a core preview shows (C14, built in T1, 16 November 2026): one entry at one version, of a collection with a
 * public API, or a version set (E4 point 4) as its owner gives it when read: `plugin` is the module that gives it (or
 * `core:<name>` for core's own), `subject` its own name for it (a release's id).
 */
export const CorePreviewTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entry'), collection: z.string().min(1).max(64), entryId: z.string().min(1).max(200), versionId: Id }),
  z.object({ kind: z.literal('set'), plugin: z.string().min(1).max(100), subject: z.string().min(1).max(200) })
])
export type CorePreviewTarget = z.infer<typeof CorePreviewTarget>

/**
 * Payload inside a core preview token: what it shows, for which frontend, in which language, made by whom (`by`, whose
 * rights every read checks again), a share link's id when it is one (revocable), and its expiry (seconds). Signed with a
 * key of its own, so a module's token is never read as a core one, nor the other way round.
 */
export const CorePreviewPayload = z.object({
  v: z.literal(1),
  target: CorePreviewTarget,
  frontend: Id,
  locale: z.string().max(10).optional(),
  by: Id,
  share: Id.optional(),
  exp: z.number().int()
})
export type CorePreviewPayload = z.infer<typeof CorePreviewPayload>
