import * as z from 'zod'
import { Id, ImageValue, Timestamp } from '../../../platform/common'

/** A language with an optional region (`nl`, `en`, `nl-BE`). Also the URL prefix of that language. */
export const LanguageCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'A language code such as nl, en or nl-BE')
export type LanguageCode = z.infer<typeof LanguageCode>

/**
 * The site's languages (decision 0015): every page exists in all of them. `visible: false` while a language is being
 * prepared: editors translate, visitors do not see it yet.
 */
export const Languages = z.object({
  default: LanguageCode,
  others: z.array(z.object({ code: LanguageCode, visible: z.boolean().default(false) })).max(20).default([])
}).superRefine((value, ctx) => {
  const seen = new Set([value.default])
  value.others.forEach((other, index) => {
    if (seen.has(other.code)) ctx.addIssue({ code: 'custom', path: ['others', index, 'code'], message: 'Each language only once' })
    seen.add(other.code)
  })
})
export type Languages = z.infer<typeof Languages>

/**
 * What differs for one of the other languages (known issue 3.7). Empty or missing fields use the default language's
 * value (`settingsIn`).
 */
export const LanguageSettings = z.object({
  siteName: z.string().trim().max(120).optional(),
  /** `%s` is replaced with the page title; empty uses the default template. */
  titleTemplate: z.union([z.literal(''), z.string().max(120).includes('%s')]).optional(),
  description: z.string().max(320).optional()
})
export type LanguageSettings = z.infer<typeof LanguageSettings>

/** An IANA time zone this runtime knows: `Europe/Amsterdam`. */
export const TimeZone = z.string().max(64).refine((zone) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}, { message: 'Unknown time zone' })

export const SiteSettings = z.object({
  siteName: z.string().trim().min(1).max(120),
  /**
   * The site's address, without trailing slash: the one place for it (decision 0049). Canonical links, the sitemap,
   * Astro's `site`, and the origin the visitor routes and visitor sign-in accept.
   */
  siteUrl: z.url().regex(/[^/]$/, 'No trailing slash'),
  languages: Languages,
  defaultSeo: z.object({
    /** `%s` is replaced with the page title. */
    titleTemplate: z.string().max(120).includes('%s'),
    description: z.string().max(320).default(''),
    image: ImageValue.nullable().default(null)
  }),
  /** Coolify (or any) deploy webhook called after publishing. `null` disables automatic deploys. */
  deployWebhookUrl: z.url({ protocol: /^https?$/ }).max(2000).nullable().default(null),
  /** Site name and SEO defaults for the other languages, by language code. */
  translations: z.record(LanguageCode, LanguageSettings).default({}),
  /**
   * The business's time zone (decision 2 of section 5): calendars' opening hours and bookings, and the days
   * analytics and retention count in.
   */
  timeZone: TimeZone.default('Europe/Amsterdam'),
  /**
   * Where the site's preview server answers (decision 0047): `<previewUrl>/preview?token=…` and the layout and
   * fragment previews, framed by the editor. Without trailing slash. `null`: no live preview in the editor.
   */
  previewUrl: z.url({ protocol: /^https?$/ }).regex(/[^/]$/, 'No trailing slash').nullable().default(null)
})
export type SiteSettings = z.infer<typeof SiteSettings>

/** The site name and SEO defaults in one language: its own where set, else the default language's. */
export function settingsIn(settings: Pick<SiteSettings, 'siteName' | 'defaultSeo' | 'translations' | 'languages'>, locale: string | undefined) {
  const own = locale && locale !== settings.languages.default ? settings.translations?.[locale] : undefined
  return {
    siteName: own?.siteName || settings.siteName,
    titleTemplate: own?.titleTemplate || settings.defaultSeo.titleTemplate,
    description: own?.description || settings.defaultSeo.description
  }
}

export const UpdateSiteSettingsInput = SiteSettings.partial()
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInput>

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'My site',
  siteUrl: 'http://localhost:4321',
  languages: { default: 'nl', others: [] },
  defaultSeo: { titleTemplate: '%s · My site', description: '', image: null },
  deployWebhookUrl: null,
  translations: {},
  timeZone: 'Europe/Amsterdam',
  // `astro dev` and the site runner serve the preview next to the site.
  previewUrl: 'http://localhost:4321'
}

export const DeployStatus = z.enum(['pending', 'sent', 'failed'])
export type DeployStatus = z.infer<typeof DeployStatus>

/** A build's outcome, as the builder reports it. */
export const BuildStatus = z.enum(['succeeded', 'failed'])
export type BuildStatus = z.infer<typeof BuildStatus>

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
  finishedAt: Timestamp.nullable(),
  /**
   * What the builder reported back after building (the site runner does, `POST /api/v1/content/deploys/report`); null
   * while it has not, or for builders that never report. Only `succeeded` means the site is up to date.
   */
  buildStatus: BuildStatus.nullable(),
  buildError: z.string().nullable(),
  builtAt: Timestamp.nullable()
})
export type Deploy = z.infer<typeof Deploy>

/** The builder's report of one build: whether it succeeded, and when it started (deploys sent before it count). */
export const ReportBuildInput = z.object({
  ok: z.boolean(),
  error: z.string().max(2000).optional(),
  startedAt: Timestamp
})
export type ReportBuildInput = z.infer<typeof ReportBuildInput>

/** Settings safe to expose publicly (no deploy webhook). */
export const PublicSettings = SiteSettings.omit({ deployWebhookUrl: true, defaultSeo: true, translations: true })
export type PublicSettings = z.infer<typeof PublicSettings>
