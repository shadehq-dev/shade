import type { DbOrTx } from '../../../platform/db'

/*
 * What settings asks of media without importing it (decision 0048; media registers at load): the type of each media
 * item, so the theme's web fonts are WOFF2 files in the media library. Until media registers, no item is known.
 */

export type MediaTypes = (db: DbOrTx, ids: readonly string[]) => Promise<Map<string, string>>

let types: MediaTypes = async () => new Map()

/** Media registers how an item's type is found. */
export function setMediaTypes(registered: MediaTypes): void {
  types = registered
}

export const mediaTypes = (): MediaTypes => types
