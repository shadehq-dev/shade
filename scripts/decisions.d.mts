/** Where the records are, from SHADE's root. */
export const DECISIONS: string
/** The records in a folder (docs/decisions by default): number → file name. */
export function records(dir?: string): Map<string, string>
/** Records without a row in the index's table. */
export function missingFromIndex(dir?: string): string[]
/** Whether a file is read for citations (not lockfiles, migrations, binaries, or docs/'s dated plans and archive). */
export function isChecked(file: string): boolean
/** What a file cites that has no record, as `file:line: number`. */
export function unknownCitations(file: string, text: string, known: Map<string, string>): string[]
/** Every unknown citation in a checkout's git files. */
export function unknownCitationsIn(checkout?: string, known?: Map<string, string>): string[]
/** A checkout's submodules, as paths inside it. */
export function submodulesOf(checkout?: string): string[]
/** Each record's points: number → labels. */
export function recordPoints(dir?: string): Map<string, Set<string>>
/** Every point a checkout cites that its record no longer has. */
export function missingPointsIn(checkout?: string, points?: Map<string, Set<string>>): string[]
