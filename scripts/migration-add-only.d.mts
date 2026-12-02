/** Where core's migrations are, from SHADE's root. */
export const CORE_MIGRATIONS: string
/** Compares two `major.minor.patch` versions. */
export function compareVersions(a: string, b: string): number
/** The version a migration's `-- contract: <version>` comment names, or null. */
export function contractRelease(sql: string): string | null
/** A migration's statements on one line each, with comments removed and string contents blanked. */
export function statementsOf(sql: string): string[]
/** What a migration's SQL does that the previous release's code would not survive. */
export function statementProblems(sql: string): { statement: string, reason: string }[]
/** What stops one new migration, one line per statement. */
export function migrationProblems(file: string, sql: string, released: string): string[]
/** Runs git in a repository and returns its output lines, or null when it fails. */
export type GitRun = (repo: string, args: string[]) => string[] | null
/** The newest release tag in the repository's history, or null before the first. */
export function lastReleaseTag(repo: string, run?: GitRun): { tag: string, version: string } | null
/** The `.sql` files under `dir` added since `tag`. */
export function addedSince(repo: string, tag: string, dir: string, run?: GitRun): string[]
/** The `.sql` files under `dir` modified or deleted (renamed included) since `tag`. */
export function changedSince(repo: string, tag: string, dir: string, run?: GitRun): string[]
/** Core's migrations and, beside this checkout in the workspace, each plugin's. */
export function migrationFolders(checkout?: string): { name: string, dir: string }[]
/** The problems and the notes of every folder's new migrations. */
export function addOnlyProblems(folders?: { name: string, dir: string }[], run?: GitRun): { problems: string[], notes: string[] }
