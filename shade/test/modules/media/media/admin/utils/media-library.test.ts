import { describe, expect, it } from 'vitest'
import { MEDIA_TILE_SIZES, MEDIA_VIEWS, readMediaPreference, writeMediaPreference } from '../../../../../../modules/media/media/admin/utils/media-library.ts'

/** A browser's storage, as a map. */
function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values }
}

const blocked = {
  getItem: () => {
    throw new Error('SecurityError')
  },
  setItem: () => {
    throw new Error('SecurityError')
  }
}

describe('media library preferences', () => {
  it('reads back a remembered choice', () => {
    const storage = memoryStorage()
    writeMediaPreference('shade-media-tile-size', 'large', storage)
    expect(readMediaPreference('shade-media-tile-size', MEDIA_TILE_SIZES, 'medium', storage)).toBe('large')
  })

  it('falls back when nothing, or something unknown, is stored', () => {
    expect(readMediaPreference('shade-media-tile-size', MEDIA_TILE_SIZES, 'medium', memoryStorage())).toBe('medium')
    expect(readMediaPreference('shade-media-view', MEDIA_VIEWS, 'grid', memoryStorage({ 'shade-media-view': 'gallery' }))).toBe('grid')
  })

  it('falls back, and does not throw, with storage blocked', () => {
    expect(readMediaPreference('shade-media-view', MEDIA_VIEWS, 'grid', blocked)).toBe('grid')
    expect(() => writeMediaPreference('shade-media-view', 'list', blocked)).not.toThrow()
  })
})
