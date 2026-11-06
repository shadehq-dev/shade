/** What `jsonProblem` allows and says: the limits and the three messages (too many values, too deep, a `__proto__` key). */
export interface JsonGuard {
  /** The most values (objects, lists, strings, numbers) the input may hold. */
  maxValues: number
  /** The deepest the JSON may nest. */
  maxDepth: number
  tooLarge: string
  tooDeep: string
  protoKey: string
}

/**
 * Why `input` can't be read, or null: too large, too deep, or holding a `__proto__` key (which careless code could
 * turn into a prototype change). Iterative, so it never overflows the stack; stops at the first problem. The guard
 * over untrusted JSON for styles and interactions, which differ only in their limits and words.
 */
export function jsonProblem(input: unknown, guard: JsonGuard): string | null {
  const stack: { value: unknown, depth: number }[] = [{ value: input, depth: 0 }]
  let values = 0
  while (stack.length) {
    const { value, depth } = stack.pop()!
    if (++values > guard.maxValues) return guard.tooLarge
    if (value === null || typeof value !== 'object') continue
    if (depth > guard.maxDepth) return guard.tooDeep
    if (!Array.isArray(value) && Object.hasOwn(value, '__proto__')) return guard.protoKey
    for (const child of Array.isArray(value) ? value : Object.values(value)) stack.push({ value: child, depth: depth + 1 })
  }
  return null
}

/**
 * A JSON copy of `value`, read once: no getters, prototypes, symbols, functions or `undefined` survive it. Not ok when
 * the value can't be written as JSON (a BigInt, a cycle, a throwing getter).
 */
export function plainCopy(value: unknown): { ok: true, value: unknown } | { ok: false } {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? { ok: false } : { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}
