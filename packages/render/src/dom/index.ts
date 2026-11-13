import { connectIsland, createIsland, type Island, type IslandOptions } from '../island.ts'
import { ISLAND_DATA_ATTRIBUTE } from '../island-data.ts'
import type { ClientIslandData } from '../resolved.ts'
import { patchChildren } from './patch.ts'

/*
 * `@shadestack/render/dom`: the browser side for pages without a framework in the browser (Astro), and SHADE's widgets'
 * behaviour for all four frameworks.
 * - `defineWidgets()`: `shade-dialog`, `shade-tabs` and `shade-menu` (widgets.ts).
 * - `mountIsland(wrapper, data, options)`: a client island on the server-rendered markup, patched in place when its
 *   state changes, its events caught on its wrapper.
 * - `defineIslands(options)`: mounts every `<shade-island>` followed by its data (`islandDataScript`, written by the renderer), also those
 *   added later.
 */

export { defineWidgets } from './widgets.ts'
export { patchChildren } from './patch.ts'

export { ISLAND_DATA_ATTRIBUTE }

/** Mounts a client island on its server-rendered wrapper. Returns a function that stops it. */
export function mountIsland(wrapper: Element, data: ClientIslandData, options: IslandOptions = {}): { island: Island, stop: () => void } {
  const island = createIsland(data, options)
  patchChildren(wrapper, island.view())
  return { island, stop: connectIsland(island, wrapper, () => patchChildren(wrapper, island.view())) }
}

/** Defines `<shade-island>`, which mounts itself when its data follows it. Safe to call again. */
export function defineIslands(options: IslandOptions = {}, registry: CustomElementRegistry | undefined = globalThis.customElements): void {
  if (!registry || registry.get('shade-island')) return
  registry.define('shade-island', class extends HTMLElement {
    #stop: (() => void) | null = null

    connectedCallback(): void {
      const script = this.nextElementSibling
      if (!script) {
        // Defined before the parser reached the data: look once more when the document is ready.
        if (this.ownerDocument.readyState === 'loading') this.ownerDocument.addEventListener('DOMContentLoaded', () => this.connectedCallback(), { once: true })
        return
      }
      if (script.localName !== 'script' || !script.hasAttribute(ISLAND_DATA_ATTRIBUTE)) return
      try {
        const data = JSON.parse(script.textContent ?? '') as ClientIslandData
        if (data.key !== this.getAttribute('data-shade-island')) return
        this.#stop = mountIsland(this, data, options).stop
      } catch {
        // Data that isn't the island's: it stays as the server rendered it.
      }
    }

    disconnectedCallback(): void {
      this.#stop?.()
      this.#stop = null
    }
  })
}
