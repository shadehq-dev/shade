/**
 * Whether `value` looks like a page's interactions with at least one in it: the frameworks' cheap check before they load
 * the runtime at all (the runtime reads them properly, `readPageInteractions`). Imports nothing, so a framework's
 * islands bundle holds it without the runtime (`@shadestack/interactions/present`).
 */
export function hasPageInteractions(value: unknown): boolean {
  const list = (value as { interactions?: unknown } | null | undefined)?.interactions
  return Array.isArray(list) && list.length > 0
}
