/**
 * Whether `value` looks like a page's interactions with at least one in it: the frameworks' cheap check before they load
 * the runtime at all (the runtime reads them properly, `readPageInteractions`). Imports nothing, so a framework's
 * islands bundle holds it without the runtime (`@shadestack/interactions/present`).
 */
export function hasPageInteractions(value: unknown): value is { interactions: unknown[] } {
  return typeof value === 'object' && value !== null && 'interactions' in value && Array.isArray(value.interactions) && value.interactions.length > 0
}
