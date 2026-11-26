/** A point's label in a citation, as a regular expression's source (`13`, `13.10`). */
export const LABEL: string
/** A record's points, as labels (`13`, `13.10`), read from its "Decision" or "What it decides" section. */
export function pointsOf(text: string): Set<string>
/** The points a text cites, with the line they are on. */
export function citedPoints(text: string): { record: string, point: string, line: number }[]
/** What a file cites that its record no longer has, as `file:line: NNNN point N`. */
export function missingPoints(file: string, text: string, points: Map<string, Set<string>>): string[]
