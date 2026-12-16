import * as z from 'zod'

import { ContentSources } from '../../../content/entries/shared/index.ts'
import { PublishedMedia } from '../../../media/media/shared/index.ts'
import { PublishedSettings } from '../../../settings/settings/shared/index.ts'
import { PublishedPageSummary } from '../../../content/paths/shared/index.ts'
import { PreviewLink, PreviewTokenPayload } from '../../../content/preview/shared/index.ts'

/*
 * Shapes of core's own content API (`/api/v1/content/*`), consumed by `@shadestack/core/sdk`, the framework packages
 * and the Astro site. Everything is resolved server-side: absolute URLs, page links as paths, media inlined. A page,
 * the layout and the theme are the website module's read models (decision 0012), which it gives under its own prefix
 * and in the site data (`read.site`); their shapes are `@shadestack/render`'s (`PublishedPage`, `PublishedLayout`,
 * `PublishedTheme`), beside the renderer that reads them, so core types none of them.
 */

// Media as the public API serves it is media's own shape.
export { PublishedMedia }

export { PreviewLink, PreviewTokenPayload, PublishedPageSummary, PublishedSettings }

const word = z.string()

/**
 * A cookie (or a key in the visitor's browser storage) a consent category sets: its name (a trailing `*` for a
 * prefix, `_ga_*`), whether the site itself sets it (`firstParty`: withdrawing consent expires it) or an outside host
 * does, and how long it lives, in whole days or for the browser session. The published site data carries consent
 * categories with their cookies, so the shape is delivery's (RS9e); the consent module fills it in.
 */
export const ConsentCookie = z.object({
  name: z.string().min(1).max(100).regex(/^[A-Za-z0-9_.-]+\*?$/),
  firstParty: z.boolean(),
  duration: z.union([z.literal('session'), z.object({ days: z.number().int().min(1).max(3650) })])
})
export type ConsentCookie = z.infer<typeof ConsentCookie>

/** A consent category as the site gets it: in the page's language, with its version (a new one asks the visitor again). */
export const PublishedConsentCategory = z.object({
  key: z.string(),
  label: z.string(),
  description: z.string(),
  purpose: z.string(),
  hosts: z.array(z.string()),
  cookies: z.array(ConsentCookie),
  privacyUrl: z.string().nullable(),
  needsProof: z.boolean(),
  /** Whether it gates its module's site head part (`consent.head`): the site renders that part inert until it is allowed. */
  head: z.boolean(),
  /** A hash of everything the category declares, its texts in every language of its module's files: it changes whenever anything does. */
  version: z.string()
})
export type PublishedConsentCategory = z.infer<typeof PublishedConsentCategory>

/**
 * The words a site's frame and SHADE's own parts on it say themselves, in the site data's language (batch ES2b): the
 * skip link, the default words of SHADE's widgets, the consent banner and an embed's notice. They come from core's
 * language files (`shade/locales`, key `site.*`), so a language is one more file; the frontend packages show them as
 * given. `{label}`, `{days}` and `{host}` are filled in by the package that shows them.
 */
export const PublishedSiteWords = z.object({
  skipLink: word,
  close: word,
  navigation: word,
  menu: word,
  colourMode: word,
  light: word,
  dark: word,
  pauseMotion: word,
  consent: z.object({
    title: word, intro: word, necessary: word, save: word, all: word, settings: word, more: word, why: word, hosts: word,
    cookies: word, session: word, day: word, days: word, firstParty: word, thirdParty: word, privacy: word, receipt: word
  }),
  embed: z.object({ notice: word, privacy: word, load: word, always: word })
})
export type PublishedSiteWords = z.infer<typeof PublishedSiteWords>

/**
 * Everything the site layout needs, fetched once per build: core's own keys. The keys modules give (`read.site`: the
 * website module's `navigation`, `footer`, `links`, `theme` and `fontFaces`, typed by the module and
 * `@shadestack/render`) pass as they gave them; core keeps no site structure (decision 0012).
 */
export const PublishedSiteData = z.object({
  /** The language the site data is in. */
  locale: z.string(),
  /** Settings; `languages.others` lists only the visible languages. */
  settings: PublishedSettings,
  /** The installed modules that are on: the layout renders their site parts' `head` (decision 0012). */
  modules: z.array(z.string()).default([]),
  /** The words the frontend packages show (the skip link, widgets, consent banner and embed notice) in `locale`. */
  words: PublishedSiteWords,
  /** What switched-on modules need consent for (decision 0017); the layout shows the banner only when not empty. */
  consent: z.array(PublishedConsentCategory).default([]),
  /** The banner configuration those categories make (logged by SHADE, decision 0017 point 6); a receipt names it. */
  consentConfiguration: z.string().nullable().default(null),
  /** Outside hosts switched-on modules' site parts load from, for the page's Content-Security-Policy. */
  contentSources: ContentSources.default({}),
  /** Whether visitors can have accounts (decision 0010): without them a server island's visitor is never signed in. */
  visitorAccounts: z.boolean().default(false)
})
export type PublishedSiteData = z.infer<typeof PublishedSiteData>
