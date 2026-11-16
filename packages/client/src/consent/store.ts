/*
 * The visitor's consent choice, kept in their own browser (localStorage), never sent to SHADE (decision 0018 point 6).
 * Free of the DOM, so it is tested on its own; `runtime.ts` wires it to the page.
 */

export const CONSENT_STORAGE_KEY = 'shade-consent'

/** A category as the choice needs it: its key and its version (a new version asks again). */
export interface ConsentCategoryVersion {
  key: string
  version: string
}

export interface ConsentChoice {
  /** The categories asked about, by key → the version asked about. */
  asked: Record<string, string>
  /** The categories the visitor allowed, sorted. */
  granted: string[]
  /** When the visitor chose (ISO). */
  at: string
  /**
   * The random id every choice of this browser shares (decision 0018 point 6): a receipt sent for a category needing
   * proof carries it, and the banner's settings show it, so the visitor can ask for their receipts.
   */
  receiptId?: string
}

const sorted = (keys: readonly string[]) => [...new Set(keys)].sort()

/**
 * The stored choice if it still holds for these categories; null when there is none, it is broken, or a category is
 * new or changed (another version). Grants for categories that are gone are dropped.
 */
export function readChoice(raw: string | null, categories: readonly ConsentCategoryVersion[]): ConsentChoice | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<ConsentChoice>
    const asked = value.asked
    if (!asked || typeof asked !== 'object' || Array.isArray(asked) || !Array.isArray(value.granted) || typeof value.at !== 'string') return null
    if (!categories.every(category => (asked as Record<string, unknown>)[category.key] === category.version)) return null
    const keys = categories.map(category => category.key)
    const receiptId = typeof value.receiptId === 'string' && /^[0-9a-f-]{36}$/.test(value.receiptId) ? value.receiptId : undefined
    return { asked: Object.fromEntries(categories.map(category => [category.key, category.version])), granted: sorted(value.granted.map(String).filter(key => keys.includes(key))), at: value.at, ...receiptId ? { receiptId } : {} }
  } catch {
    return null
  }
}

/** A new choice: only categories that were asked about can be allowed; it keeps the browser's receipt id, if any. */
export function makeChoice(categories: readonly ConsentCategoryVersion[], granted: readonly string[], now = new Date(), receiptId?: string): ConsentChoice {
  const keys = categories.map(category => category.key)
  return { asked: Object.fromEntries(categories.map(category => [category.key, category.version])), granted: sorted(granted.filter(key => keys.includes(key))), at: now.toISOString(), ...receiptId ? { receiptId } : {} }
}

/** What a receipt sends (`POST /api/v1/user/account/consent-receipt`): no address, browser or page. */
export function receiptBody(choice: ConsentChoice, configuration: string): { receiptId: string, configuration: string, choices: { key: string, version: string, granted: boolean }[] } {
  return {
    receiptId: choice.receiptId!,
    configuration,
    choices: Object.entries(choice.asked).map(([key, version]) => ({ key, version, granted: choice.granted.includes(key) }))
  }
}

/** The categories allowed before and not any more: withdrawing one reloads the page and expires its cookies. */
export function withdrawnKeys(before: ConsentChoice | null, after: ConsentChoice): string[] {
  return (before?.granted ?? []).filter(key => !after.granted.includes(key))
}
