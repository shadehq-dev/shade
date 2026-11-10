import { describe, expect, it } from 'vitest'
import { sourceItemValue } from '../src/published.ts'

describe('sourceItemValue', () => {
  it('gives an item its fields, with its id and path winning over fields of those names', () => {
    expect(sourceItemValue({ id: 'a', data: { title: 'Hallo', id: 'x', path: '/x' }, path: '/nieuws/hallo' })).toEqual({ title: 'Hallo', id: 'a', path: '/nieuws/hallo' })
    expect(sourceItemValue({ id: 'b', data: { title: 'Zonder pagina' } })).toEqual({ title: 'Zonder pagina', id: 'b', path: null })
  })
})
