import type { ResolvedNode } from './resolved.ts'

/*
 * Deferred server islands outside Astro (decision 0017): a static page's placeholder carries its payload sealed
 * (seal.ts, server), filled in the browser from the site's own route (`@shadestack/render/server-islands`).
 */

/** The placeholder's attribute holding its sealed payload. */
export const DEFER_ATTRIBUTE = 'data-shade-defer'

/** The site's own route that renders a deferred island for the visitor asking: `GET /shade-island?island=…`. */
export const SERVER_ISLAND_ROUTE = '/shade-island'
export const SERVER_ISLAND_PARAMETER = 'island'

/** The longest sealed payload, in characters: it travels in the address, which servers cap. Longer: for nobody. */
export const SERVER_ISLAND_TOKEN_LIMIT = 8_000

/** The sealed payloads in a result's nodes, in page order. */
export function deferredIslands(nodes: readonly ResolvedNode[]): string[] {
  const out: string[] = []
  const stack = [...nodes].reverse()
  while (stack.length) {
    const node = stack.pop()!
    if (node.kind === 'server-island') {
      const token = node.attributes[DEFER_ATTRIBUTE]
      if (!node.children && typeof token === 'string') out.push(token)
    } else if (node.kind === 'element' || node.kind === 'code') {
      stack.push(...(node.kind === 'element' ? node.children : Object.values(node.slots).flat()).toReversed())
    }
  }
  return out
}
