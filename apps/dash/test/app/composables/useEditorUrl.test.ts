import { describe, expect, it } from 'vitest'
import { editorPath } from '../../../app/composables/useEditorUrl.ts'

describe('where an entry is edited', () => {
  it('opens a singleton on its own form and any other entry on the collection\'s form', () => {
    expect(editorPath({ singleton: true }, 'footer', '1')).toBe('/collections/footer/singleton')
    expect(editorPath({}, 'posts', 'abc')).toBe('/collections/posts/abc')
    expect(editorPath(undefined, 'unknown', 'abc')).toBe('/collections/unknown/abc')
  })

  it('opens the collection\'s own editor when it names one, with the entry\'s id where the route asks for it', () => {
    expect(editorPath({ singleton: true, admin: { editorRoute: '/modules/shop/settings' } }, 'shop-settings', '1')).toBe('/modules/shop/settings')
    expect(editorPath({ admin: { editorRoute: '/modules/shop/products/:id' } }, 'products', 'abc')).toBe('/modules/shop/products/abc')
  })
})
