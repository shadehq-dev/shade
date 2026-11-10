import { afterEach, describe, expect, it, vi } from 'vitest'
import { config } from 'zod'

describe('zod without compiled parsers (`@shadestack/tree/jitless`)', () => {
  afterEach(() => {
    config({ jitless: undefined })
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('turns them off in a browser, so a schema never tries `new Function`', async () => {
    vi.stubGlobal('document', {})
    await import('../src/jitless.ts')
    expect(config().jitless).toBe(true)
  })

  it('leaves them on a server', async () => {
    await import('../src/jitless.ts')
    expect(config().jitless).toBeUndefined()
  })
})
