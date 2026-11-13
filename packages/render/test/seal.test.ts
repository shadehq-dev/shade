import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { DEFER_ATTRIBUTE, deferredIslands, SERVER_ISLAND_TOKEN_LIMIT } from '../src/defer.ts'
import { pageHtml } from '../src/page.ts'
import type { ResolvedServerIsland } from '../src/resolved.ts'
import { resolvePage, serverIslandPayload } from '../src/resolve.ts'
import { openServerIsland, sealServerIsland, sealServerIslands } from '../src/seal.ts'
import { bound, el, text, tree } from '../src/test-helpers.ts'

const SECRET = 'a-test-secret-of-at-least-32-characters'
const OTHER = 'another-test-secret-of-32-characters-or-more'

const members = (): TreeNode[] => [{
  id: 'si',
  type: 'island',
  render: 'server',
  children: [{ id: 'if', type: 'if', condition: bound('visitor.name == "admin"'), then: [el('p', 'p', {}, [text('t', 'admin only secret')])], else: [el('o', 'p', {}, [text('o', 'Hello')])] }]
} as TreeNode]

const deferred = (nodes: TreeNode[]) => resolvePage({ tree: tree(...nodes), locale: 'en', serverIslands: 'defer' })

afterEach(() => {
  vi.useRealTimers()
})

describe('sealServerIslands and openServerIsland (decision 0017)', () => {
  it('seals each deferred island\'s payload into its placeholder, readable by nobody, and opens it with the secret', async () => {
    const result = deferred(members())
    const sealed = await sealServerIslands(result, SECRET)
    const [token] = deferredIslands(sealed.nodes)
    expect(token).toMatch(/^[\w-]+$/)
    expect((sealed.nodes[0] as ResolvedServerIsland).attributes[DEFER_ATTRIBUTE]).toBe(token)
    // Neither branch is readable on the page or in its data, which may go through a framework's page data.
    expect(JSON.stringify(sealed)).not.toContain('admin only secret')
    expect(JSON.stringify(sealed)).not.toContain('Hello')
    expect(await openServerIsland(token!, SECRET)).toEqual(serverIslandPayload(result, 'si'))
    // The original result is left as it was.
    expect((result.nodes[0] as ResolvedServerIsland).attributes[DEFER_ATTRIBUTE]).toBeUndefined()
  })

  it('seals afresh each time: the same payload never gives the same token', async () => {
    const payload = serverIslandPayload(deferred(members()), 'si')!
    expect(await sealServerIsland(payload, SECRET)).not.toBe(await sealServerIsland(payload, SECRET))
  })

  it('refuses a token changed, cut, made up, too long or sealed with another secret, without throwing', async () => {
    const [token] = deferredIslands((await sealServerIslands(deferred(members()), SECRET)).nodes)
    const at = Math.floor(token!.length / 2)
    for (const bad of [
      token!.slice(0, at) + (token![at] === 'A' ? 'B' : 'A') + token!.slice(at + 1),
      token!.slice(0, -4),
      `${token}AAAA`,
      'not a token',
      '',
      'A'.repeat(40),
      '%%%',
      'A'.repeat(SERVER_ISLAND_TOKEN_LIMIT + 1)
    ]) expect(await openServerIsland(bad, SECRET), bad.slice(0, 40)).toBeNull()
    expect(await openServerIsland(token!, OTHER)).toBeNull()
  })

  it('refuses a token older than its build may be (a year by default, or the time given), or sealed in the future', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-01T12:00:00Z') })
    const payload = serverIslandPayload(deferred(members()), 'si')!
    const token = await sealServerIsland(payload, SECRET)
    vi.setSystemTime(new Date('2027-11-01T11:59:59Z'))
    expect(await openServerIsland(token, SECRET)).toEqual(payload)
    expect(await openServerIsland(token, SECRET, 7 * 86_400_000)).toBeNull()
    vi.setSystemTime(new Date('2027-11-01T12:00:01Z'))
    expect(await openServerIsland(token, SECRET)).toBeNull()
    vi.setSystemTime(new Date('2026-10-31T12:00:00Z'))
    expect(await openServerIsland(token, SECRET)).toBeNull()
  })

  it('needs a secret of at least 32 characters, and says so when sealing', async () => {
    await expect(sealServerIslands(deferred(members()), 'short')).rejects.toThrow(/at least 32/)
    await expect(sealServerIslands(deferred([el('p', 'p', {}, [text('t', 'No islands')])]), '')).rejects.toThrow(/at least 32/)
  })

  it('reaches islands inside elements, and leaves islands rendered at once and a copy\'s placeholders alone', async () => {
    const nested = deferred([el('h', 'header', {}, members())])
    expect(deferredIslands((await sealServerIslands(nested, SECRET)).nodes)).toHaveLength(1)
    // A copy has no payloads (they stay with the result `resolvePage` gave): its placeholders stay for nobody.
    expect(deferredIslands((await sealServerIslands({ ...nested }, SECRET)).nodes)).toEqual([])
    const now = resolvePage({ tree: tree(...members()), locale: 'en', visitor: { name: 'Ada' } })
    expect(pageHtml(await sealServerIslands(now, SECRET))).toBe(pageHtml(now))
  })

  it('leaves an island whose sealed payload is too long for an address for nobody, with an issue', async () => {
    const long = 'x'.repeat(SERVER_ISLAND_TOKEN_LIMIT)
    const big = deferred([{ id: 'si', type: 'island', render: 'server', children: [{ id: 'if', type: 'if', condition: bound('visitor.signedIn'), then: [el('p', 'p', {}, [text('t', long)])], else: [] }] } as TreeNode])
    const sealed = await sealServerIslands(big, SECRET)
    expect(deferredIslands(sealed.nodes)).toEqual([])
    expect(pageHtml(sealed)).toBe('<shade-island data-shade-island="si"></shade-island>')
    expect(sealed.issues).toContainEqual(expect.objectContaining({ code: 'too-large', island: 'si' }))
  })
})
