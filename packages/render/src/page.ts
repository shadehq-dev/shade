import { createIsland } from './island'
import { toHtml, type HtmlOptions } from './html'
import type { ClientIslandData, ResolvedNode } from './resolved'
import type { RenderResult } from './resolve'

/*
 * Helpers for renderers: a client island's first view (what the server renders before the browser takes over), a
 * page as HTML with its islands' first views, and an island's data as the content of a `<script type="application/
 * json">` that no text in it can end.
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
