/*
 * The visitor's consent choice, kept in their own browser (localStorage), never sent to the CMS. Browser-safe and
 * free of the DOM, so it can be tested on its own; ConsentBanner.astro wires it to the page (decision 0027).
 */

export const CONSENT_STORAGE_KEY = 'shade-consent'

export interface ConsentChoice {
  /** The categories asked about, sorted: a new category asks again. */
  asked: string[]
  /** The categories the visitor allowed. */
  granted: string[]
  /** When the visitor chose (ISO). */
  at: string
}

const sorted = (keys: readonly string[]) => [...new Set(keys)].sort()

/** The stored choice if it is still valid for these categories; null when there is none or a category is new. */
export function readChoice(raw: string | null, keys: readonly string[]): ConsentChoice | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<ConsentChoice>
    if (!Array.isArray(value.asked) || !Array.isArray(value.granted) || typeof value.at !== 'string') return null
    const asked = new Set(value.asked)
    if (!keys.every(key => asked.has(key))) return null
    return { asked: sorted(value.asked.map(String)), granted: sorted(value.granted.map(String).filter(key => keys.includes(key))), at: value.at }
  } catch {
    return null
  }
}

/** A new choice: only categories that were asked about can be granted. */
export function makeChoice(keys: readonly string[], granted: readonly string[], now = new Date()): ConsentChoice {
  return { asked: sorted(keys), granted: sorted(granted.filter(key => keys.includes(key))), at: now.toISOString() }
}
