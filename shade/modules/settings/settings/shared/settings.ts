import * as z from 'zod'
import { BaseUpdatedAt, ImageValue } from '../../../../kernel/common.ts'
import { Theme } from '../../../team/team/shared/index.ts'

/** A language with an optional region (`nl`, `en`, `nl-BE`). Also the URL prefix of that language. */
export const LanguageCode = z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'A language code such as nl, en or nl-BE')
export type LanguageCode = z.infer<typeof LanguageCode>

/**
 * The site's languages (decision 0008): every page exists in all of them. `visible: false` while a language is being
 * prepared: editors translate, visitors do not see it yet.
 */
export const Languages = z.object({
  default: LanguageCode,
  others: z.array(z.object({ code: LanguageCode, visible: z.boolean().default(false) })).max(20).default([])
}).superRefine((value, ctx) => {
  const seen = new Set([value.default])
  value.others.forEach((other, index) => {
    if (seen.has(other.code)) ctx.addIssue({ code: 'custom', path: ['others', index, 'code'], message: 'Each language only once', params: { key: 'settings.errors.languageTwice' } })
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

/**
 * The zones the runtime already took, so the settings read on most requests don't build an Intl.DateTimeFormat each
 * time. Only known zones are kept: there are a few hundred, and an unknown one is checked again.
 */
const knownZones = new Set<string>()

/** An IANA time zone this runtime knows: `Europe/Amsterdam`. */
export const TimeZone = z.string().max(64).refine((zone) => {
  if (knownZones.has(zone)) return true
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    knownZones.add(zone)
    return true
  } catch {
    return false
  }
}, { message: 'Unknown time zone', params: { key: 'settings.errors.unknownTimeZone' } })

export const SiteSettings = z.object({
  siteName: z.string().trim().min(1).max(120),
  /**
   * The site's address, without trailing slash: the one place for it (decision 0016). Canonical links, the sitemap,
   * Astro's `site`, and the origin the account API's routes and accounts' sign-in accept.
   */
  siteUrl: z.url().regex(/[^/]$/, 'No trailing slash'),
  languages: Languages,
  defaultSeo: z.object({
    /** `%s` is replaced with the page title. */
    titleTemplate: z.string().max(120).includes('%s'),
    description: z.string().max(320).default(''),
    image: ImageValue.nullable().default(null)
  }),
  /** Site name and SEO defaults for the other languages, by language code. */
  translations: z.record(LanguageCode, LanguageSettings).default({}),
  /**
   * The business's time zone (decision 2 of section 5): time rules, holds of time, and the days
   * analytics and retention count in.
   */
  timeZone: TimeZone.default('Europe/Amsterdam'),
  /** The admin's default theme for the team (decision 0012 point 12); null keeps the preset. Saved only by `setTeamAppearance`. */
  teamTheme: Theme.nullable().default(null)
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

/** The settings as the Settings screen loads them: with when they were last saved (null before the first save). */
export type SiteSettingsView = SiteSettings & { updatedAt: string | null }

/**
 * Any of the settings; `defaultSeo` with any of its fields (the rest are kept). `baseUpdatedAt`: the settings' `updatedAt`
 * as the form loaded them, which a save of `languages` or `translations` (each sent whole) is checked against.
 */
export const UpdateSiteSettingsInput = SiteSettings.omit({ teamTheme: true }).extend({ defaultSeo: SiteSettings.shape.defaultSeo.partial() }).partial()
  .extend({ baseUpdatedAt: BaseUpdatedAt })
export type UpdateSiteSettingsInput = z.infer<typeof UpdateSiteSettingsInput>

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'My site',
  siteUrl: 'http://localhost:4321',
  languages: { default: 'nl', others: [] },
  defaultSeo: { titleTemplate: '%s · My site', description: '', image: null },
  translations: {},
  timeZone: 'Europe/Amsterdam',
  teamTheme: null
}

/** Settings safe to expose publicly. */
export const PublishedSettings = SiteSettings.omit({ defaultSeo: true, translations: true, teamTheme: true })
export type PublishedSettings = z.infer<typeof PublishedSettings>
