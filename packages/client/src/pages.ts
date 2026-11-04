import { createShadeClient, ShadeApiError, type ShadeClient } from '@shadestack/core/sdk'
import type { PublishedPage } from '@shadestack/core/schema'
import { childLists, type TreeNode } from '@shadestack/tree'

/*
 * What a framework's catch-all route needs, once for every framework package (`@shadestack/next`, `@shadestack/nuxt`,
 * `@shadestack/sveltekit`): the read client from the environment and the page at a path.
 */

/** The read client from `SHADE_API_URL` and `SHADE_API_TOKEN` (a read token), on the server only. */
export function shadeFromEnv(env: Record<string, string | undefined>): ShadeClient {
  const baseUrl = env.SHADE_API_URL
  const token = env.SHADE_API_TOKEN
  if (!baseUrl || !token) throw new Error('Set SHADE_API_URL and SHADE_API_TOKEN (an API token with read scope)')
  return createShadeClient({ baseUrl, token })
}

/**
 * The slug at a route's segments, as frameworks hand them over: some still percent-encoded (Next.js), some decoded
 * already (Nuxt, SvelteKit). Decoding again is safe for every slug SHADE allows (no `%` in one); a segment that is
 * not valid percent-encoding is no page: null.
 */
export function slugOfSegments(segments: readonly string[]): string | null {
  const parts: string[] = []
  for (const segment of segments) {
    if (!segment) continue
    try {
      parts.push(decodeURIComponent(segment))
    } catch {
      return null
    }
  }
  return parts.join('/')
}

/**
 * The published page at a catch-all route's segments, or null when there is none (answer 404). No segments is the
 * home page; a malformed segment is no page, never an error.
 */
export async function findPage(client: ShadeClient, segments: readonly string[], locale?: string): Promise<PublishedPage | null> {
  const slug = slugOfSegments(segments)
  if (slug === null) return null
  try {
    return await client.page(slug, locale)
  } catch (error) {
    if (error instanceof ShadeApiError && error.status === 404) return null
    throw error
  }
}

/**
 * Whether a page's tree has its own `h1` anywhere it can show one: inside elements, both branches of an `if`, an
 * `each` and its empty state, islands, slot fallbacks and the content given to a component's slots. A page without
 * gets its title as a visually hidden `h1` (for screen readers); one with must not get a second.
 */
export function hasMainHeading(tree: unknown): boolean {
  const stack: TreeNode[] = [...((tree as { nodes?: TreeNode[] } | null)?.nodes ?? [])]
  while (stack.length) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (node.type === 'element' && node.tag === 'h1') return true
    for (const [, children] of childLists(node)) stack.push(...children)
  }
  return false
}
