import { describe, expect, it, vi } from 'vitest'
import { shadePreviewHeaders } from '../src/preview.ts'

describe('the preview\'s data route in Nuxt (decision 0017)', () => {
  it('sends the preview\'s data route with the preview\'s headers, so its JSON is never cached', () => {
    const setHeader = vi.fn()
    shadePreviewHeaders({ node: { res: { setHeader } } })
    expect(setHeader).toHaveBeenCalledWith('cache-control', 'no-store')
    expect(setHeader).toHaveBeenCalledWith('x-robots-tag', 'noindex, nofollow')
    expect(setHeader).toHaveBeenCalledWith('referrer-policy', 'no-referrer')
  })
})
