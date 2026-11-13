import { render } from 'svelte/server'
import { describe, expect, it, vi } from 'vitest'
import { resolvePage } from '@shadestack/render'
import { el, show, tree } from '@shadestack/tree/build'
import { shadeNoStore } from '../src/index.ts'
import ShadeTree from '../src/ShadeTree.svelte'

// A file of its own: what `ShadeTree` tells, it tells once per process, so no other test may have told it first.
describe('shadeNoStore', () => {
  it('sends a page that is the visitor\'s own with no-store from load, and ShadeTree warns once of one it never saw', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const island = { id: 'si', type: 'island', render: 'server', children: [el('p', 'p', [show('t', 'visitor.name')])] }
    const setHeaders = vi.fn()
    const kept = shadeNoStore(resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Ada' } }), setHeaders)
    expect(setHeaders).toHaveBeenCalledWith({ 'cache-control': 'private, no-store' })
    void render(ShadeTree, { props: { result: kept } }).body
    void render(ShadeTree, { props: { result: resolvePage({ tree: tree(island as never), locale: 'en' }) } }).body
    expect(warn).not.toHaveBeenCalled()
    void render(ShadeTree, { props: { result: resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Ada' } }) } }).body
    void render(ShadeTree, { props: { result: resolvePage({ tree: tree(island as never), locale: 'en', visitor: { name: 'Bo' } }) } }).body
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0]![0]).toMatch(/shadeNoStore\(result, setHeaders\)/)
    warn.mockRestore()
  })
})
