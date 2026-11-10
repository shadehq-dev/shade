/*
 * Size limits, checked on the raw input before anything else reads it. Styles arrive from the editor, the API or the
 * AI; a huge or deeply nested input must be refused cheaply, without recursion a crafted input could overflow.
 */

import { jsonProblem } from './json-guard.ts'

/** The most values (objects, lists, strings, numbers) one style sheet may hold. */
export const MAX_VALUES = 400_000
/** The deepest the JSON may nest. A real sheet is about ten levels deep. */
export const MAX_JSON_DEPTH = 16

/** The most of each part a sheet may have; `validateStyles` refuses more. */
export const LIMITS = {
  breakpoints: 8,
  containers: 32,
  collections: 16,
  variables: 1000,
  classes: 2000,
  localStyles: 5000,
  rulesPerStyle: 64,
  declarationsPerRule: 96,
  listItems: 8,
  shadowLayers: 4,
  gradientStops: 8,
  tracks: 12,
  /** Rows, and cells in a row, of `grid-template-areas`. */
  areaRows: 12,
  areaColumns: 12,
  filterFunctions: 8,
  polygonPoints: 24,
  fontFamilies: 8,
  contentLength: 100,
  nameLength: 64
} as const

/** Why `input` can't be read as styles, or null (the shared guard over untrusted JSON, `jsonProblem`). */
export function inputProblem(input: unknown): string | null {
  return jsonProblem(input, {
    maxValues: MAX_VALUES,
    maxDepth: MAX_JSON_DEPTH,
    tooLarge: `The styles are too large (more than ${MAX_VALUES} values)`,
    tooDeep: `The styles are nested too deeply (more than ${MAX_JSON_DEPTH} levels)`,
    protoKey: 'Styles cannot hold the key __proto__'
  })
}
