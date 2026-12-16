import * as z from 'zod'

import { FLAVOUR_IDS, type FlavourInstallReport, type FlavourManifest } from './flavour.ts'
import { LanguageCode } from '../../../modules/settings/settings/shared/index.ts'

/*
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner is made, the admin's first
 * run asks the site's language first (set before any package, audit A4), then a flavour — website, shop or bookings
 * (marked "coming" until they ship, RS8) or bare — with the optional sample content checkbox (RS6f) and the
 * catalogue's fetch address in plain words (decision 0001 point 10). `SHADE_FLAVOUR` makes the same choice at the
 * owner's first sign-in, without the screen, never adding sample content. Browser-safe: no imports of the loader,
 * the signing or the fetch.
 */

/** The languages the first run offers for the site: the ones SHADE itself ships (the admin's locales). */
export const FIRST_RUN_LANGUAGES = [{ code: 'en', name: 'English' }, { code: 'nl', name: 'Nederlands' }] as const

/** The first run's choice, as the screen sends it: the language first, then the flavour, and the sample content. */
export const FirstRunChoice = z.object({
  /** The site's default language, set before any package is fetched or installed (audit A4). */
  language: LanguageCode,
  flavour: z.enum(FLAVOUR_IDS),
  /** Sample content (RS6f), off by default; only offered when the chosen flavour has some. */
  sampleContent: z.boolean().default(false)
}).strict()

export type FirstRunChoice = z.output<typeof FirstRunChoice>

/** One flavour as the first run shows it: its manifest, or "coming" when the catalogue ships no such flavour yet. */
export interface FirstRunFlavour {
  id: string
  /** The flavour's manifest, null when it is "coming" (shop and bookings until RS8). */
  manifest: FlavourManifest | null
  /** The bare flavour is always there: it fetches nothing. */
  bare: boolean
}

/** What the first run shows (`GET /api/packages/first-run`): the flavours, the fetch address in plain words, the languages. */
export interface FirstRunOverview {
  flavours: FirstRunFlavour[]
  /**
   * Where the packages come from, in plain words (decision 0001 point 10): the catalogue's address, or the mirror
   * folder's path; null when nothing is configured (a flavour install then uses the default address).
   */
  catalogue: { kind: 'address' | 'folder', label: string } | null
  /** `SHADE_FLAVOUR` when set: the choice already made without the screen, so the step is not open. */
  envFlavour: string | null
  /** The languages the owner may choose for the site. */
  languages: { code: string, name: string }[]
}

/** What choosing did (`POST /api/packages/first-run`): the language set, then the pipeline's report. */
export interface FirstRunResult extends FlavourInstallReport {
  language: string
  sampleContent: boolean
}
