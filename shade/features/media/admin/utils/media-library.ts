/** How the media library shows its items: as a grid of tiles or as a list. */
export const MEDIA_VIEWS = ['grid', 'list'] as const
export type MediaView = typeof MEDIA_VIEWS[number]

/** The grid's tile sizes: more, smaller tiles per row or fewer, larger ones. */
export const MEDIA_TILE_SIZES = ['small', 'medium', 'large'] as const
export type MediaTileSize = typeof MEDIA_TILE_SIZES[number]

/**
 * A choice remembered in this browser under `key`: the stored value when it is one of `choices`, else `fallback`
 * (nothing stored yet, an old or edited value, or storage blocked).
 */
export function readMediaPreference<T extends string>(key: string, choices: readonly T[], fallback: T, storage: Pick<Storage, 'getItem'> = localStorage): T {
  try {
    const stored = storage.getItem(key)
    return choices.find(choice => choice === stored) ?? fallback
  } catch {
    return fallback
  }
}

/** Remembers a choice in this browser; with storage blocked it is simply not remembered. */
export function writeMediaPreference(key: string, value: string, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(key, value)
  } catch {
    // Storage blocked or full: not remembered.
  }
}
