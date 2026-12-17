import { z } from 'zod'
import { compareVersions } from '../../../../kernel/modules/compat.ts'

/*
 * A module's changelog in its package (decision 0011 point 12, batch UP1): what changed in each version, written by
 * `shade-module build` from the module's CHANGELOG.md (`## <version>` headings) and covered by the signature. The
 * install screen shows the versions after the installed one, up to the new one, so an update says what it changes, not
 * only what it asks for. Plain text, shown as is.
 */

/** The most versions a package carries, and the longest notes of one. */
export const MAX_CHANGELOG_VERSIONS = 30
export const MAX_CHANGELOG_NOTES = 4000

const ModuleChangelogEntry = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Use a version such as 1.0.0').max(40),
  notes: z.string().max(MAX_CHANGELOG_NOTES)
}).strict()
export type ModuleChangelogEntry = z.infer<typeof ModuleChangelogEntry>

const COMPARABLE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** The changelog, newest first. */
export const ModuleChangelog = z.array(ModuleChangelogEntry).max(MAX_CHANGELOG_VERSIONS)

/** The entries after `previous` (none installed: none, a new install has nothing that changed), up to `version`, newest first. */
export function changelogBetween(changelog: readonly ModuleChangelogEntry[] | undefined, previous: string | null, version: string): ModuleChangelogEntry[] {
  // A version with build metadata (`1.2.0+abc`) is no version to order by: nothing to show rather than a guess.
  if (!changelog || previous === null || !COMPARABLE.test(previous) || !COMPARABLE.test(version)) return []
  return changelog
    .filter(entry => compareVersions(entry.version, previous) > 0 && compareVersions(entry.version, version) <= 0)
    .sort((a, b) => compareVersions(b.version, a.version))
}
