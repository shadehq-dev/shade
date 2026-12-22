import * as z from 'zod'

/*
 * A preset (decision 0019 point 5.5, batch RS6c): one named way to start a site, as a manifest in the signed catalogue
 * index — the modules it switches on and the official packages it installs (with version ranges), the default
 * language, the starter's name and whether sample content exists (RS6f). The release job resolves the manifest with
 * the module resolver into one signed list (a `kind: 'preset'` file, `kernel/modules/preset-list.ts`); the instance
 * checks that list again at install. Website, shop, bookings and bare; only website ships now (shop and bookings in
 * RS8). Browser-safe: no imports of the loader or the signing.
 */

/** The presets a first run may offer: website, shop, bookings and bare (shop and bookings marked "coming" until RS8). */
export const PRESET_IDS = ['website', 'shop', 'bookings', 'bare'] as const

/** One of the preset ids. */
export type PresetId = (typeof PRESET_IDS)[number]

/** The bare preset: no package, no switch, and it calls nothing (the pipeline makes no outbound call for it). */
export const BARE_PRESET = 'bare'

const Name = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)
/** A text in the admin's languages: English always, Dutch when given (the admin falls back to English). */
const Texts = z.object({ en: z.string().trim().min(1).max(200), nl: z.string().trim().min(1).max(200).optional() }).strict()
const Language = z.string().regex(/^[a-z]{2}(?:-[A-Za-z]+)?$/, 'A language tag such as en or nl-NL')

/** One official package a preset installs, with the version range it takes (decision 0012's ranges). */
export const PresetPackage = z.object({
  name: Name,
  /** The versions of the package the preset takes: a range within one major version, as a `requires` range. */
  range: z.string().min(1).max(100)
}).strict()
export type PresetPackage = z.output<typeof PresetPackage>

/**
 * A preset's manifest, as the signed index lists it (`presets`): what the first run shows and the release job
 * resolves. `modules` are built-in modules to switch on; `packages` the official ones to install.
 */
export const PresetManifest = z.object({
  id: z.enum(PRESET_IDS),
  title: Texts,
  description: Texts.optional(),
  /** The default language the first run sets before any package (audit A4). */
  language: Language,
  /** The starter's name (the owner-to-be), as the instance's first team member is called. */
  starter: Name,
  /** Whether the preset has sample content to offer (RS6f), off by default on the first run. */
  sampleContent: z.boolean().default(false),
  /** Built-in modules the preset switches on (M2's cascade). */
  modules: z.array(Name).max(50).default([]),
  /** The official packages the preset installs, with version ranges. */
  packages: z.array(PresetPackage).max(20).default([])
}).strict()
export type PresetManifest = z.output<typeof PresetManifest>

/** What the install pipeline did for one preset (batch RS6c): the packages it installed and the modules it switched on, in order. */
export interface PresetInstallReport {
  preset: string
  /** The verified index the preset came from; null for the bare preset, which fetches nothing. */
  index: { sequence: number, date: string, signedBy: string } | null
  /** The packages installed, in the list's order, each through the upload's path. */
  installed: { name: string, version: string, signer: string }[]
  /** The modules switched on, in the list's order (M2's cascade). */
  switchedOn: string[]
  /** The restart the pipeline asked for, as an admin's restart does (decision 0004 point 7); null for bare. */
  restartRequestedAt: string | null
}

// ---------------------------------------------------------------- the catalogue's fixed paths

/*
 * The fixed paths the catalogue is fetched at (batch RS6c): the fetch builds these and nothing else — no query, no
 * cookie, no header naming the instance. A mirror is a folder holding the same files at the same paths.
 */

/** The signed index's path, relative to the catalogue's address or folder. */
export const CATALOGUE_INDEX_PATH = 'index.json'
/** The signed revocation list's path, relative to the catalogue's address or folder (RS6e's daily fetch). */
export const REVOCATIONS_PATH = 'revocations.json'
/** A preset's signed, resolved list's path, relative to the catalogue's address or folder. */
export const presetPath = (id: string): string => `presets/${id}.json`
/** A preset's signed sample content's path, relative to the catalogue's address or folder (RS6f; the release job writes it). */
export const samplePath = (id: string): string => `sample/${id}.json`
/** A package's path, relative to the catalogue's address or folder: `<name>-<version>.json` under `packages/`. */
export const packagePath = (name: string, version: string): string => `packages/${name}-${version}.json`
/** A package file's bytes, by content hash: `<name>-<version>.files/<sha256hex>` under `packages/` (format 3). */
export const packageFilePath = (name: string, version: string, hash: string): string => `packages/${name}-${version}.files/${hash}`
