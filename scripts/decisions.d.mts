/** Where the records are, from SHADE's root. */
export const DECISIONS: string
/** The records in a folder (docs/decisions by default): number → file name. */
export function records(dir?: string): Map<string, string>
/** Records without a row in the index's table. */
export function missingFromIndex(dir?: string): string[]
/** Whether a file is read for citations (not lockfiles, migrations, binaries, or docs/'s dated plans and archive). */
export function isChecked(file: string): boolean
/** Whether a four-digit number at `index` is not a decision (a migration's, `0000`). */
export function notADecision(text: string, index: number, number: string): boolean
/** What a file cites that has no record, as `file:line: number`; `own` is a plugin checkout's own records. */
export function unknownCitations(file: string, text: string, known: Map<string, string>, own?: Map<string, string>): string[]
/** A plugin's records: number → its file and points. */
export type PluginRecords = Map<string, { file: string, points: Set<string> }>
/** The official plugins under each folder's `modules/`: name → its records. */
export function pluginRecords(folders: string[]): Map<string, PluginRecords>
/** What a file cites of a plugin's records that is not there, as `file:line: package:number` (and `point N`). */
export function unknownPluginCitations(file: string, text: string, plugins: Map<string, PluginRecords>): string[]
/** A checkout's own records, when it is not SHADE's (a plugin's). */
export function ownRecords(checkout: string): Map<string, string>
/** Every unknown citation in a checkout's git files, SHADE's records and the plugins'. */
export function unknownCitationsIn(checkout?: string, known?: Map<string, string>, plugins?: Map<string, PluginRecords>): string[]
/** A checkout's submodules, as paths inside it. */
export function submodulesOf(checkout?: string): string[]
/** Each record's points: number → labels. */
export function recordPoints(dir?: string): Map<string, Set<string>>
/** Records' history appendices, which cite by the numbers of their day. */
export const HISTORY: string
/** Every point a checkout cites that its record no longer has (not in the history appendices). */
export function missingPointsIn(checkout?: string, points?: Map<string, Set<string>>): string[]
