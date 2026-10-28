/*
 * The About screen (decision 0020, amended 28 October 2026): SHADE's version, its NOTICE and the licences of the
 * third-party packages the built image carries. The NOTICE is read from the build, so a fork that keeps the file keeps
 * the screen right.
 */

/** One third-party package in the built API and admin, as `pnpm licenses list` names it. */
export interface ThirdPartyLicence {
  name: string
  versions: string[]
  /** Its SPDX licence expression (`MIT`, `Apache-2.0 AND LGPL-3.0-or-later`). */
  license: string
}

/** What the About screen shows. */
export interface AboutShade {
  version: string
  /** SHADE's licence, as an SPDX id. */
  licence: 'Apache-2.0'
  /** The NOTICE text, or null when the running build has none. */
  notice: string | null
  /** The third-party packages, by name, or null when the running build has no list (a development server). */
  thirdParty: ThirdPartyLicence[] | null
}
