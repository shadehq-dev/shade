/*
 * Size limits, checked on the raw input before anything else reads it. Styles arrive from the editor, the API or the
 * AI; a huge or deeply nested input must be refused cheaply, without recursion a crafted input could overflow.
 */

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
  fontFamilies: 8,
  contentLength: 100,
  nameLength: 64
} as const

/**
 * Why `input` can't be read as styles, or null: too large, too deep, or holding a `__proto__` key (which careless code
 * could turn into a prototype change). Iterative, so it never overflows the stack; stops at the first problem.
 */
export function inputProblem(input: unknown): string | null {
  const stack: { value: unknown, depth: number }[] = [{ value: input, depth: 0 }]
  let values = 0
  while (stack.length) {
    const { value, depth } = stack.pop()!
    if (++values > MAX_VALUES) return `The styles are too large (more than ${MAX_VALUES} values)`
    if (value === null || typeof value !== 'object') continue
    if (depth > MAX_JSON_DEPTH) return `The styles are nested too deeply (more than ${MAX_JSON_DEPTH} levels)`
    if (!Array.isArray(value) && Object.hasOwn(value, '__proto__')) return 'Styles cannot hold the key __proto__'
    for (const child of Array.isArray(value) ? value : Object.values(value)) stack.push({ value: child, depth: depth + 1 })
  }
  return null
}
