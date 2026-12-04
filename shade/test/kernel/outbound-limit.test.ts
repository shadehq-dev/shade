import { beforeEach, describe, expect, it } from 'vitest'
import { useBreakers } from '../../kernel/breaker.ts'
import { memoryCoordination } from '../../kernel/coordination/memory.ts'
import { guardedFetch, OutboundFailure, type OutboundPolicy } from '../../kernel/outbound.ts'
import { countOutboundCall, effectiveOutboundLimit, listOutboundUse, OUTBOUND_LIMIT_DEFAULT, useOutboundCounters } from '../../kernel/outbound-limit.ts'

/*
 * The limit on a module's calls out per host (decision 0011 point 13; `kernel/outbound-limit.ts`): counted before the
 * breaker, refused at once, the lowest of the default, the module's declaration and an admin's.
 */

const anyHttps: OutboundPolicy = { check: () => ({ allow: true }) }
let sent = 0
const seams = {
  resolve: async () => ['8.8.8.8'],
  send: async () => {
    sent++
    return new Response('ok')
  }
}
const call = (owner: string, url: string, callsPerMinute?: number) => guardedFetch(url, {}, anyHttps, { ...seams, owner, ...(callsPerMinute ? { callsPerMinute } : {}) })

beforeEach(() => {
  useBreakers(null)
  useOutboundCounters(memoryCoordination().counters)
  sent = 0
})

describe('effectiveOutboundLimit', () => {
  it('is the lowest of the default, what a plugin declared and what an admin set, never above the default', () => {
    expect(effectiveOutboundLimit()).toBe(OUTBOUND_LIMIT_DEFAULT)
    expect(effectiveOutboundLimit(30, null)).toBe(30)
    expect(effectiveOutboundLimit(30, 10)).toBe(10)
    expect(effectiveOutboundLimit(30, 50)).toBe(30)
    expect(effectiveOutboundLimit(5000, 9000)).toBe(OUTBOUND_LIMIT_DEFAULT)
  })
})

describe('a plugin\'s calls out', () => {
  it('are refused at once over the limit, with when to try again, and never sent', async () => {
    for (let i = 0; i < 3; i++) await call('package:shop', 'https://api.example.test/a', 3)
    expect(sent).toBe(3)
    const error = await call('package:shop', 'https://api.example.test/b', 3).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OutboundFailure)
    expect(error).toMatchObject({ reason: 'throttled', target: 'api.example.test' })
    expect((error as OutboundFailure).retryAt).toBeGreaterThan(Date.now())
    expect((error as OutboundFailure).message).toContain('shop')
    expect(sent).toBe(3)
  })

  it('count per plugin and per host: another host and another plugin have their own', async () => {
    for (let i = 0; i < 2; i++) await call('package:shop', 'https://api.example.test/', 2)
    await expect(call('package:shop', 'https://other.example.test/', 2)).resolves.toBeInstanceOf(Response)
    await expect(call('package:blog', 'https://api.example.test/', 2)).resolves.toBeInstanceOf(Response)
    await expect(call('package:shop', 'https://api.example.test/', 2)).rejects.toMatchObject({ reason: 'throttled' })
  })

  it('a host with another port is another host, and the path and query make no difference', async () => {
    await call('package:shop', 'https://api.example.test/a?x=1', 1)
    await expect(call('package:shop', 'https://api.example.test/b', 1)).rejects.toMatchObject({ reason: 'throttled' })
    await expect(call('package:shop', 'https://api.example.test:8443/b', 1)).resolves.toBeInstanceOf(Response)
  })

  it('count against the default when no lower limit is given', async () => {
    for (let i = 0; i < OUTBOUND_LIMIT_DEFAULT; i++) await countOutboundCall('package:shop', 'https://api.example.test/')
    await expect(countOutboundCall('package:shop', 'https://api.example.test/')).rejects.toMatchObject({ reason: 'throttled' })
  })

  it('leave core\'s own callers alone', async () => {
    for (let i = 0; i < 5; i++) await call('webhooks', 'https://api.example.test/', 1)
    expect(sent).toBe(5)
  })

  it('never count as failures for the breaker: it stays closed however often a plugin is throttled', async () => {
    for (let i = 0; i < 30; i++) await call('package:shop', 'https://api.example.test/', 1).catch(() => {})
    expect(sent).toBe(1)
    const { listBreakers } = await import('../../kernel/breaker.ts')
    expect(await listBreakers()).toEqual([])
  })
})

describe('the use listed for the Modules page', () => {
  it('has the calls and the throttled calls of each plugin and host, the most throttled first', async () => {
    for (let i = 0; i < 4; i++) await call('package:shop', 'https://api.example.test/', 2).catch(() => {})
    await call('package:blog', 'https://feed.example.test:8443/')
    expect(await listOutboundUse()).toEqual([
      { plugin: 'shop', host: 'api.example.test', calls: 4, throttled: 2 },
      { plugin: 'blog', host: 'feed.example.test:8443', calls: 1, throttled: 0 }
    ])
  })
})
