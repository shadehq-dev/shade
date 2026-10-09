import * as z from 'zod'
import { Id, Timestamp } from '../../../platform/common'
import { ImageValue } from '../../entries/shared/values'

export const SiteSettings = z.object({
  siteName: z.string().trim().min(1).max(120),
  /** Public URL of the static site, without trailing slash. Used for canonical URLs and the sitemap. */
  siteUrl: z.url().regex(/[^/]$/, 'No trailing slash'),
  /** BCP 47 language tag for `<html lang>`, e.g. `en`, `nl-NL`. */
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/),
  defaultSeo: z.object({
    /** `%s` is replaced with the page title. */
    titleTemplate: z.string().max(120).includes('%s'),
    description: z.string().max(320).default(''),
    image: ImageValue.nullable().default(null)
  }),
  /** Coolify (or any) deploy webhook called after publishing. `null` disables automatic deploys. */
  deployWebhookUrl: z.url().nullable().default(null)
})
export type SiteSettings = z.infer<typeof SiteSettings>

export const UpdateSiteSettingsInput = SiteSettings.partial()
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInput>

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'My site',
  siteUrl: 'http://localhost:4321',
  locale: 'en',
  defaultSeo: { titleTemplate: '%s · My site', description: '', image: null },
  deployWebhookUrl: null
}

export const DeployStatus = z.enum(['pending', 'sent', 'failed'])
export type DeployStatus = z.infer<typeof DeployStatus>

/** One webhook call in the deploy log. */
export const Deploy = z.object({
  id: Id,
  status: DeployStatus,
  /** Reasons of every request coalesced into this call. */
  reasons: z.array(z.string()),
  responseStatus: z.number().int().nullable(),
  error: z.string().nullable(),
  requestedById: Id.nullable(),
  createdAt: Timestamp,
  finishedAt: Timestamp.nullable()
})
export type Deploy = z.infer<typeof Deploy>
