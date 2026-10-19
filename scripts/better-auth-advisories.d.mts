/** Where decision 0069 lives, whose advisory check names every advisory reviewed. */
export const DECISION: string
/** The Better Auth packages pnpm's lockfile installs, each with its versions. */
export function installedPackages(lockfile: string): Record<string, string[]>
/** -1, 0 or 1, as semver orders versions (a prerelease before its release). */
export function compareVersions(a: string, b: string): number
/** Whether a version is in one of GitHub's vulnerable ranges (`>= 1.4.0, < 1.4.6`); an unreadable range counts. */
export function inRange(version: string, range: string | null | undefined): boolean
export interface CoveringAdvisory {
  id: string
  summary: string
  severity: string
  published: string
  /** `name@version` of each installed package it covers. */
  packages: string[]
}
/** The advisories (GitHub's repository or Advisory Database shape) that cover an installed version; one naming no package counts as `better-auth`'s. */
export function covering(advisories: unknown[], installed: Record<string, string[]>): CoveringAdvisory[]
/** The GHSA ids a decision record names. */
export function namedIn(record: string): Set<string>
