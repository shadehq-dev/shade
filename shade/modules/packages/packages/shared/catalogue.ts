import * as z from 'zod'
import type { InstallPath } from './install.ts'
import type { PresetManifest } from './preset.ts'

/*
 * The module catalogue (decision 0011 point 10, amended by batch RS6c): `SHADE_MODULE_CATALOGUE` names an address
 * (`https://catalogue.shadehq.dev` by default when a preset is chosen) or a folder (the mirror). Core reads its
 * signed `index.json` (batch RS6b) — the presets' manifests and the packages it holds — and nothing else: the old
 * `purposes.json` and the first-run step it fed are gone, replaced by the presets and the install pipeline
 * (`preset.ts`). Each chosen package still goes through the install path a manual upload takes, with its checks,
 * consent and trust.
 */

/** One package in the index, as the first-run step lists it. */
export interface CataloguePackage {
  name: string
  version: string
  /** Who signed it: a release key of the image, so "official". */
  signer: 'official'
  /**
   * The install path a manual upload of this file takes: `package` (a server package a release key signed installs
   * trusted, no approval), as the upload's check decides.
   */
  path: Extract<InstallPath, 'package'>
}

/** The catalogue as core reads it from the signed index: the presets' manifests and the packages it holds. */
export interface ModuleCatalogue {
  presets: PresetManifest[]
  packages: CataloguePackage[]
}

/** Ending the first-run step (`POST /api/packages/setup/finish`): gone through, or skipped. */
export const FinishModuleSetupInput = z.object({ skipped: z.boolean() }).strict()
