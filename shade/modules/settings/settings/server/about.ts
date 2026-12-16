import type { ServiceContext } from '../../../../kernel/context.ts'
import { assertSignedIn } from '../../../../kernel/permissions.ts'
import { SHADE_VERSION } from '../../../../kernel/version.ts'
import type { AboutShade, ThirdPartyLicence } from '../shared/about.ts'

/** What the API read from its build: the NOTICE text and the third-party packages' licences. */
export interface AboutFiles {
  notice: string | null
  thirdParty: ThirdPartyLicence[] | null
}

/**
 * The About screen (decision 0005, amended 28 October 2026): SHADE's version, its licence and NOTICE, and the
 * licences of the packages the build carries. Every signed-in team member may read it; what it shows is public.
 */
export function aboutShade(ctx: ServiceContext, files: AboutFiles): AboutShade {
  assertSignedIn(ctx.actor)
  return { version: SHADE_VERSION, licence: 'Apache-2.0', notice: files.notice, thirdParty: files.thirdParty }
}
