import { beforeEach, describe, expect, it } from 'vitest'
import { setUpdateFeedSeams, updateNotice, UPDATE_FEED_KEPT_MS } from '../../../../../modules/operations/upgrades/server/notice.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { useBreakers } from '../../../../../kernel/breaker.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'

const FEED = 'https://updates.example.org/shade.json'

describe('the update notice (batch UP3)', () => {
  const admin: Actor = { id: '00000000-0000-4000-8000-0000000000a1', role: 'admin', name: 'Ada' }
  const editor: Actor = { id: '00000000-0000-4000-8000-0000000000b2', role: 'editor', name: 'Ed' }
  const ctx = (actor: Actor = admin) => ({ actor, via: 'admin' }) as unknown as ServiceContext
  const calls: { url: string, method: string, headers: Record<string, string> }[] = []
  let answer: () => Response
  const feed = (...releases: object[]) => () => Response.json({ format: 1, releases })

  beforeEach(() => {
    calls.length = 0
    useBreakers(null)
    answer = feed()
    setUpdateFeedSeams({
      resolve: async () => ['93.184.215.14'],
      send: async (url, request) => {
        calls.push({ url: url.href, method: request.method, headers: Object.fromEntries(request.headers) })
        return answer()
      }
    })
  })

  it('asks nobody without a feed, the default', async () => {
    expect(await updateNotice(ctx(), { feedUrl: null, current: '0.1.0' })).toEqual({ feed: false, newer: null, problem: null, checkedAt: null })
    expect(calls).toEqual([])
  })

  it('is for those who see the updates only', async () => {
    await expect(updateNotice(ctx(editor), { feedUrl: FEED, current: '0.1.0' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(calls).toEqual([])
  })

  it('names the newest release newer than the running one, leaving pre-releases out, with a plain GET', async () => {
    answer = feed(
      { version: '0.1.0', date: '2026-11-20' },
      { version: '0.3.0', date: '2026-12-15', notes: 'https://example.org/releases/0.3.0' },
      { version: '0.2.0' },
      { version: '0.4.0-beta.1' }
    )
    const notice = await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' }, 1_000)
    expect(notice).toEqual({ feed: true, newer: { version: '0.3.0', date: '2026-12-15', notes: 'https://example.org/releases/0.3.0' }, problem: null, checkedAt: new Date(1_000).toISOString() })
    expect(calls).toEqual([{ url: FEED, method: 'GET', headers: { accept: 'application/json' } }])
  })

  it('names nothing when the running version is the newest', async () => {
    answer = feed({ version: '0.1.0' }, { version: '0.0.9' })
    expect((await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' })).newer).toBeNull()
  })

  it('keeps an answer for a while before asking again', async () => {
    answer = feed({ version: '0.2.0' })
    await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' }, 0)
    answer = feed({ version: '0.3.0' })
    expect((await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' }, UPDATE_FEED_KEPT_MS - 1)).newer?.version).toBe('0.2.0')
    expect((await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' }, UPDATE_FEED_KEPT_MS)).newer?.version).toBe('0.3.0')
    expect(calls).toHaveLength(2)
  })

  it('refuses a feed that is not the format, and says so', async () => {
    for (const bad of [
      () => new Response('not json', { headers: { 'content-type': 'application/json' } }),
      () => Response.json({ format: 2, releases: [] }),
      () => Response.json({ format: 1, releases: [{ version: 'latest' }] }),
      () => Response.json({ format: 1, releases: [{ version: '0.2.0', notes: 'javascript:alert(1)' }] }),
      () => Response.json({ format: 1, releases: [{ version: '0.2.0', extra: true }] })
    ]) {
      setUpdateFeedSeams({ resolve: async () => ['93.184.215.14'], send: async () => bad() })
      expect(await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' })).toMatchObject({ feed: true, newer: null, problem: 'invalid' })
    }
  })

  it('says the feed was unreachable for an error status, a failed connection or an answer over the cap', async () => {
    for (const bad of [
      () => new Response('gone', { status: 404 }),
      () => {
        throw new Error('connection refused')
      },
      () => new Response('x'.repeat(65 * 1024))
    ]) {
      useBreakers(null)
      setUpdateFeedSeams({ resolve: async () => ['93.184.215.14'], send: async () => bad() })
      expect(await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' })).toMatchObject({ feed: true, newer: null, problem: 'unreachable' })
    }
  })

  it('never calls an address inside the network', async () => {
    setUpdateFeedSeams({ resolve: async () => ['10.0.0.5'], send: async () => feed({ version: '0.2.0' })() })
    expect(await updateNotice(ctx(), { feedUrl: FEED, current: '0.1.0' })).toMatchObject({ newer: null, problem: 'unreachable' })
  })
})
