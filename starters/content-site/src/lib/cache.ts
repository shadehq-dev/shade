/*
 * Reads of SHADE kept for a few minutes per key (pages, languages, search terms), so a busy page asks SHADE once. A
 * publish clears them at once through the rebuild route (`forget`), so the time is only a fallback for a site whose
 * build hook isn't set. A failed read is never kept.
 */

export interface ReadCache {
  read<T>(key: string, load: () => Promise<T>): Promise<T>
  forget(): void
}

export function readCache(keepMs: number, now: () => number = Date.now): ReadCache {
  const kept = new Map<string, { at: number, value: Promise<unknown> }>()
  return {
    read<T>(key: string, load: () => Promise<T>): Promise<T> {
      const hit = kept.get(key)
      if (hit && now() - hit.at < keepMs) return hit.value as Promise<T>
      const value = load()
      kept.set(key, { at: now(), value })
      value.catch(() => {
        if (kept.get(key)?.value === value) kept.delete(key)
      })
      return value
    },
    forget: () => kept.clear()
  }
}
