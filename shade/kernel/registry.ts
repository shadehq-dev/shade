/*
 * A registry of things by name, kept by the module that owns it (review kernel 11): capabilities, queues, core
 * events' listeners, "who uses this" answers. What a second registration of a name does is said once, where the
 * registry is made, instead of each registry its own way:
 * - `replace` (the default): the newer one wins. A module evaluated again in development registers again, and must not
 *   count twice.
 * - `refuse`: two of a name are a mistake (two queues of one name would share one stream), so it throws.
 */

export interface Registry<T> {
  register(name: string, item: T): void
  get(name: string): T | undefined
  has(name: string): boolean
  /** In registration order (a replaced item keeps its place). */
  names(): string[]
  values(): T[]
  entries(): [string, T][]
  unregister(name: string): void
  /** Forgets everything (a loader before it registers again, tests). */
  clear(): void
}

/** A registry of `what` (named in its refusal), replacing or refusing a name registered again. */
export function createRegistry<T>(what: string, duplicates: 'replace' | 'refuse' = 'replace'): Registry<T> {
  const items = new Map<string, T>()
  return {
    register(name, item) {
      if (duplicates === 'refuse' && items.has(name)) throw new Error(`The ${what} ${name} is registered twice`)
      items.set(name, item)
    },
    get: name => items.get(name),
    has: name => items.has(name),
    names: () => [...items.keys()],
    values: () => [...items.values()],
    entries: () => [...items.entries()],
    unregister: name => void items.delete(name),
    clear: () => items.clear()
  }
}
