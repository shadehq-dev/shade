/** The renumbering's map: the new records, and each old record's main record, whether it split, and its points. */
export interface DecisionsMap {
  records: Record<string, { file: string, title: string, repository?: string }>
  old: Record<string, { record: string, split: boolean, points: Record<string, string> }>
}
/** The map in `decisions-map.json`, or another file. */
export function readMap(file?: string): DecisionsMap
/** Where split records cited without a point go instead of their main record, and why (empty: not listed). */
export type Mains = Record<string, { record: string, why: string }>
/** One line rewritten, with what a person must look at. */
export function renumberLine(line: string, map: DecisionsMap, mains?: Mains): { text: string, changed: number, review: string[] }
/** Where a file's split records cited without a point go: by its own point citations, or to the plugin's own record. */
export function mainsOf(text: string, map: DecisionsMap, plugin?: string): Mains
/** A text rewritten, only on the lines `only` holds (1-based) when given; `plugin` names the plugin whose repository it is. */
export function renumberText(file: string, text: string, map: DecisionsMap, only?: Set<number>, plugin?: string): { text: string, changed: number, review: string[] }
/** Whether the renumbering rewrites a file. */
export function isRenumbered(file: string): boolean
/** The lines each file added since `ref`: file → line numbers. */
export function addedLines(checkout: string, ref: string): Map<string, Set<number>>
/** A checkout renumbered. */
export function renumberCheckout(checkout: string, map: DecisionsMap, options?: { dryRun?: boolean, since?: string }): { files: number, changed: number, review: string[] }
