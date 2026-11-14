import { afterEach, describe, expect, it, vi } from 'vitest'

const items = new Map<string, string>()
const storage = {
  getKeys: async (base: string) => [...items.keys()].filter(key => key.startsWith(`${base}:`)),
  removeItem: async (key: string) => {
    items.delete(key)
  }
}
vi.mock('h3', () => ({
  defineEventHandler: (handler: unknown) => handler,
  toWebRequest: (event: Request) => event
}))
vi.mock('nitropack/runtime', () => ({
  useStorage: (base: string) => {
    if (base !== 'cache') throw new Error(`no storage ${base}`)
    return storage
  }
}))

async function route(): Promise<(request: Request) => Promise<Response>> {
  return (await import('../../../src/runtime/server/rebuild-route.ts') as unknown as { default: (request: Request) => Promise<Response> }).default
}

describe('the module\'s rebuild route (SHADE\'s build hook)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    items.clear()
  })

  it('clears Nitro\'s cached pages and handlers for the token it was given, and nothing else in the cache', async () => {
    vi.stubEnv('SHADE_REBUILD_TOKEN', 'secret')
    items.set('nitro:routes:_:about.json', 'a').set('nitro:handlers:_:shade-page.json', 'b').set('nitro:functions:rates:x.json', 'c')
    const answer = await (await route())(new Request('https://example.org/shade-rebuild?token=secret', { method: 'POST' }))
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({ cleared: 2 })
    expect([...items.keys()]).toEqual(['nitro:functions:rates:x.json'])
  })

  it('clears nothing for a wrong token, or while the site has none', async () => {
    items.set('nitro:routes:_:about.json', 'a')
    vi.stubEnv('SHADE_REBUILD_TOKEN', 'secret')
    expect((await (await route())(new Request('https://example.org/shade-rebuild?token=nope', { method: 'POST' }))).status).toBe(401)
    vi.stubEnv('SHADE_REBUILD_TOKEN', '')
    expect((await (await route())(new Request('https://example.org/shade-rebuild?token=', { method: 'POST' }))).status).toBe(401)
    expect(items.size).toBe(1)
  })
})
