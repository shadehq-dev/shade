import { ISLAND_DATA_ATTRIBUTE } from './island-data.ts'
import { scriptJson } from './page.ts'
import type { ClientIslandData } from './resolved.ts'

/**
 * A client island's data as the script element that follows its `<shade-island>` wrapper, where `defineIslands` reads
 * it. Every renderer that writes the wrapper by hand writes the data with this, so no text in the island's state can
 * end the script.
 */
export function islandDataScript(island: ClientIslandData): string {
  return `<script type="application/json" ${ISLAND_DATA_ATTRIBUTE}>${scriptJson(island)}</script>`
}
