import { childLists, type TreeNode } from '@shadestack/tree'
import { createIsland } from './island.ts'
import { toHtml, type HtmlOptions } from './html.ts'
import type { ClientIslandData, ResolvedNode } from './resolved.ts'
import type { RenderResult } from './resolve.ts'

/*
 * Helpers for renderers: a client island's first view (what the server renders before the browser takes over), a
 * page as HTML with its islands' first views, whether a page's tree has its own `h1`, and an island's data as the
 * content of a `<script type="application/json">` that no text in it can end.
 */

/** What a client island shows with its first state. */
export function initialView(island: ClientIslandData): readonly ResolvedNode[] {
  return createIsland(island, { onError: () => {} }).view()
}

/** A resolved page as HTML, client islands with their first view, code components as `code` writes them. */
export function pageHtml(result: Pick<RenderResult, 'nodes'>, options: Pick<HtmlOptions, 'code'> = {}): string {
  return toHtml(result.nodes, { ...options, islandView: node => initialView(node.island) })
}

/** What JSON may hold that could end a script element or start a comment in it, and the two line separators. */
const SCRIPT_UNSAFE = new RegExp('[<>&\\u2028\\u2029]', 'g')

/**
 * JSON for inside a `<script type="application/json">`: `<`, `>`, `&` and the line separators escaped, so no text in
 * the data can close the script element or start a comment.
 */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(SCRIPT_UNSAFE, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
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
