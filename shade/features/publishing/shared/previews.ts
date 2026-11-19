import * as z from 'zod'
import type { PublishedEntry } from '../../entries/shared/index.ts'

/*
 * Core previews of collection entries and version sets (C14, built in T1, 16 November 2026; sets E4): a signed link to a
 * frontend's preview route that shows a draft, or a whole set (a release), as it would be published. Plain links live 10 minutes; a share
 * link up to 7 days, listed and revocable. Every read checks its maker's rights again.
 */

/** How long a share link lives, in hours: 1 to 168 (7 days). */
export const PREVIEW_SHARE_MAX_HOURS = 168

/** What a preview link is made with: the frontend (else the only one with a preview route), the language, a share's hours. */
export const CreatePreviewInput = z.object({
  frontendId: z.uuid().optional(),
  locale: z.string().max(10).optional(),
  /** A share link that lives this many hours (1 to 168) and can be revoked; without it, a 10-minute link. */
  shareHours: z.number().int().min(1).max(PREVIEW_SHARE_MAX_HOURS).optional()
})
export type CreatePreviewInput = z.infer<typeof CreatePreviewInput>

/** An entry's preview: the version to show (its latest without one), and the rest as for a release. */
export const CreateEntryPreviewInput = CreatePreviewInput.extend({ versionId: z.uuid().optional() })
export type CreateEntryPreviewInput = z.infer<typeof CreateEntryPreviewInput>

/** A version set's preview (E4 point 4): the plugin's own name for the set (a release's id), and the rest as for an entry. */
export const CreateSetPreviewInput = CreatePreviewInput.extend({ subject: z.string().trim().min(1).max(200) })
export type CreateSetPreviewInput = z.infer<typeof CreateSetPreviewInput>

/** A preview link: open it, or for a share, send it. `share` is the share link's id. */
export interface PreviewLinkResult {
  url: string
  token: string
  expiresAt: string
  share: string | null
}

/** A frontend that previews: one with a preview route. */
export interface PreviewFrontend {
  id: string
  name: string
}

/** A share link as the admin lists it (never its token). */
export interface PreviewShare {
  id: string
  frontend: string
  locale: string | null
  versionId: string | null
  createdBy: string | null
  createdAt: string
  expiresAt: string
  revokedAt: string | null
}

/**
 * What `GET /api/v1/content/preview?token=…` gives: an entry's draft, or a version set (a release) as it would be
 * published, in the published shapes: its `entries`, and what it takes off (`removed`).
 */
export type ContentPreview
  = | { kind: 'entry', locale: string | null, entry: PublishedEntry }
    | { kind: 'set', locale: string | null, name: string, entries: PublishedEntry[], removed: { collection: string, id: string }[] }

/** The content API's preview query. */
export const ContentPreviewQuery = z.object({ token: z.string().min(1).max(4000) })
