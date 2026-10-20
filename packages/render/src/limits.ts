/*
 * Render limits (decision 0017). A stored tree is within the tree's own limits (5,000 nodes, 64 levels), but rendering
 * multiplies it: a component used in a loop renders its tree once per item, a component that places itself (or two
 * that place each other) would never stop, and a loop over a large list repeats everything in it. So rendering has
 * limits of its own, and refuses past them instead of rendering part:
 * - `instances`: components inside components, at most this deep; a component inside itself is refused at once;
 * - `items`: the most items one loop renders (a data source gives at most 100, decision 0005);
 * - `nodes`: the most nodes one render resolves, over the whole page (or one island);
 * - `text`: the most characters of text one render gives.
 * A page's client islands' first views (what the server renders of them) are part of the page: they share one budget,
 * what the page left of its own (`RenderBudget`), so many islands can't each give a full render's worth.
 */
export const RENDER_LIMITS = {
  instances: 16,
  items: 1000,
  nodes: 20_000,
  text: 2_000_000
} as const

/** What is left of a render's nodes and text, spent by everything that shares it. */
export interface RenderBudget {
  nodes: number
  text: number
}

/** Thrown when a render passes a limit; the rendering core catches it and renders nothing for what it stopped. */
export class RenderLimitError extends Error {
  override readonly name = 'RenderLimitError'
}

export const limitError = (message: string): RenderLimitError => new RenderLimitError(message)
