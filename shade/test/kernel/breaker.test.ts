import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BREAKER_FIRST_OPEN_MS, BREAKER_MAX_OPEN_MS, breakerKey, breakerUnavailable, forgetOpenBreakers, judgeCall, listBreakers, memoryBreakers, openBreakerIn, resetBreaker, retryAfterOf, throughBreaker, useBreakers } from '../../kernel/breaker.ts'
import { OutboundFailure, OutboundRefusal } from '../../kernel/outbound-errors.ts'
import type { Breakers } from '../../kernel/ports.ts'
import { metrics } from '../../kernel/metrics.ts'

/*
 * A call through a breaker (decision 0019 point 13): what counts as a failure, refusing without calling while open, the probe,
 * a plugin's keys, and failing open when the shared breakers (Redis) do not answer.
 */

const MOLLIE = 'https://api.mollie.com/v2'
const failing = () => Promise.resolve(new Response('', { status: 503 }))
const answering = () => Promise.resolve(new Response('{}', { status: 200 }))

async function openIt(owner = 'payments', target = MOLLIE) {
  for (let i = 0; i < 5; i++) await throughBreaker(owner, target, failing, { timeoutMs: 10_000 })
}

describe('a call through a breaker (decision 0019 point 13)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-11T14:00:00Z'))
    useBreakers(memoryBreakers(undefined, () => 0))
  })
  afterEach(() => {
    useBreakers(null)
    vi.useRealTimers()
  })

  it('counts only timeouts, connection errors, 5xx (not 501) and 429 as failures', () => {
    expect(judgeCall({ result: new Response('', { status: 503 }) })).toEqual({ kind: 'failure', note: '503' })
    expect(judgeCall({ result: new Response('', { status: 501 }) })).toEqual({ kind: 'answer' })
    expect(judgeCall({ result: new Response('', { status: 404 }) })).toEqual({ kind: 'answer' })
    expect(judgeCall({ result: new Response('', { status: 429, headers: { 'retry-after': '120' } }) })).toEqual({ kind: 'failure', note: '429', retryAfterMs: 120_000 })
    expect(judgeCall({ error: new OutboundFailure('timeout', 'https://x.example') })).toEqual({ kind: 'failure', note: 'timeout' })
    expect(judgeCall({ error: new OutboundFailure('size', 'https://x.example') })).toEqual({ kind: 'answer' })
    expect(judgeCall({ error: new OutboundRefusal('internal', 'https://x.example') })).toEqual({ kind: 'neither' })
    expect(judgeCall({ error: new OutboundFailure('open', 'x.example', 'open', 1) })).toEqual({ kind: 'neither' })
    expect(judgeCall({ error: new DOMException('stopped', 'AbortError') })).toEqual({ kind: 'neither' })
    expect(judgeCall({ error: new DOMException('slow', 'TimeoutError') })).toEqual({ kind: 'failure', note: 'timeout' })
    expect(judgeCall({ error: new TypeError('fetch failed') })).toEqual({ kind: 'failure', note: 'connection' })
    expect(retryAfterOf('Wed, 11 Nov 2026 14:05:00 GMT', Date.parse('2026-11-11T14:00:00Z'))).toBe(300_000)
    expect(retryAfterOf('soon')).toBeUndefined()
  })

  it('keys a breaker by owner and host, with the port when there is one', () => {
    expect(breakerKey('payments', MOLLIE)).toBe('payments:api.mollie.com')
    expect(breakerKey('plugin:shop', new URL('https://api.example.com:8443/a?token=secret'))).toBe('plugin:shop:api.example.com:8443')
    expect(breakerKey('email', 'smtp.example.com:587')).toBe('email:smtp.example.com:587')
  })

  it('stops calling once open, says when it tries again, and lets one probe out after', async () => {
    await openIt()
    let calls = 0
    const call = () => {
      calls++
      return answering()
    }
    const refused = await throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 }).catch((error: unknown) => error)
    expect(calls).toBe(0)
    expect(refused).toBeInstanceOf(OutboundFailure)
    expect(refused).toMatchObject({ reason: 'open', target: 'api.mollie.com', retryAt: Date.now() + BREAKER_FIRST_OPEN_MS })
    expect((refused as Error).message).toBe('SHADE stopped calling api.mollie.com after repeated failures; it tries again at 14:00 UTC')
    // Another owner calling the same host is not stopped.
    await throughBreaker('plugin:shop', MOLLIE, call, { timeoutMs: 10_000 })
    expect(calls).toBe(1)

    vi.setSystemTime(Date.now() + BREAKER_FIRST_OPEN_MS)
    await expect(throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })).resolves.toBeInstanceOf(Response)
    expect(calls).toBe(2)
    // The probe answered: closed, calls go out again.
    await throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })
    expect(calls).toBe(3)
  })

  it('counts a probe the caller stopped as neither: the breaker stays half-open for the probe\'s turn, then lets another probe out', async () => {
    await openIt()
    vi.setSystemTime(Date.now() + BREAKER_FIRST_OPEN_MS)
    const stopped = () => Promise.reject(new DOMException('stopped', 'AbortError'))
    await expect(throughBreaker('payments', MOLLIE, stopped, { timeoutMs: 10_000 })).rejects.toMatchObject({ name: 'AbortError' })
    // Nothing was recorded: not closed by an answer, not opened again by a failure.
    expect((await listBreakers()).map(breaker => breaker.state)).toEqual(['half-open'])
    let calls = 0
    const call = () => {
      calls++
      return answering()
    }
    // During the stopped probe's turn every other call is refused, told to come back when the turn ends.
    await expect(throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open', retryAt: Date.now() + 10_000 })
    expect(calls).toBe(0)
    // Once its turn ran out, the next call is the probe; its answer closes the breaker.
    vi.setSystemTime(Date.now() + 10_000)
    await throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })
    expect(calls).toBe(1)
    expect(await listBreakers()).toEqual([])
  })

  it('stays open for a 429\'s Retry-After when it is longer than the open time, up to the longest open time', async () => {
    const limited = (seconds: number) => () => Promise.resolve(new Response('', { status: 429, headers: { 'retry-after': String(seconds) } }))
    for (let i = 0; i < 5; i++) await throughBreaker('payments', MOLLIE, limited(120), { timeoutMs: 10_000 })
    await expect(throughBreaker('payments', MOLLIE, answering, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open', retryAt: Date.now() + 120_000 })

    // A wait past the longest open time (5 minutes) is cut to it.
    for (let i = 0; i < 5; i++) await throughBreaker('email', 'smtp.example.com:587', limited(3600), { timeoutMs: 10_000 })
    await expect(throughBreaker('email', 'smtp.example.com:587', answering, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open', retryAt: Date.now() + BREAKER_MAX_OPEN_MS })
  })

  it('makes the first call after "Try now" the probe: a failure there opens the breaker again at once (point 10)', async () => {
    await openIt()
    expect(await resetBreaker(breakerKey('payments', MOLLIE))).toBe(true)
    await throughBreaker('payments', MOLLIE, failing, { timeoutMs: 10_000 })
    expect((await listBreakers()).map(breaker => breaker.state)).toEqual(['open'])
    let calls = 0
    await expect(throughBreaker('payments', MOLLIE, () => {
      calls++
      return answering()
    }, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open' })
    expect(calls).toBe(0)
  })

  it('forgets what this container saw open when told another one tried it now (point 10)', async () => {
    const shared = memoryBreakers(undefined, () => 0)
    useBreakers(shared)
    await openIt()
    let calls = 0
    const call = () => {
      calls++
      return answering()
    }
    // "Try now" in another container: the shared breaker is half-open, but this one still refuses from what it saw.
    await shared.reset(breakerKey('payments', MOLLIE))
    await expect(throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open' })
    expect(calls).toBe(0)
    // The message arrives: the next call asks the shared breakers, goes out as the probe and closes it.
    forgetOpenBreakers()
    await throughBreaker('payments', MOLLIE, call, { timeoutMs: 10_000 })
    expect(calls).toBe(1)
    expect(await listBreakers()).toEqual([])
  })

  it('counts opens and refused calls, and the state, per owner and host (decision 0019 point 13.12)', async () => {
    await openIt('payments', 'https://metrics.example.com')
    await expect(throughBreaker('payments', 'https://metrics.example.com', answering, { timeoutMs: 10_000 })).rejects.toMatchObject({ reason: 'open' })
    const text = await metrics.render()
    expect(text).toMatch(/shade_breaker_opens_total\{owner="payments",host="metrics\.example\.com"\} 1\n/)
    expect(text).toMatch(/shade_breaker_refused_total\{owner="payments",host="metrics\.example\.com"\} 1\n/)
    expect(text).toMatch(/shade_breaker_state\{owner="payments",host="metrics\.example\.com"\} 2\n/)
  })

  it('never opens on 4xx answers or refusals', async () => {
    for (let i = 0; i < 10; i++) await throughBreaker('webhooks', 'https://hooks.example.com/x', () => Promise.resolve(new Response('', { status: 400 })), { timeoutMs: 10_000 })
    for (let i = 0; i < 10; i++) {
      await expect(throughBreaker('webhooks', 'https://hooks.example.com/x', () => Promise.reject(new OutboundRefusal('internal', 'https://hooks.example.com')), { timeoutMs: 10_000 })).rejects.toBeInstanceOf(OutboundRefusal)
    }
    await expect(throughBreaker('webhooks', 'https://hooks.example.com/x', answering, { timeoutMs: 10_000 })).resolves.toBeInstanceOf(Response)
  })

  it('gives a plugin\'s breakers a group of at most 50 keys', async () => {
    const recorded: unknown[] = []
    const breakers = memoryBreakers()
    useBreakers({ ...breakers, record: async (key, outcome) => {
      recorded.push(outcome.group)
      return breakers.record(key, outcome)
    } })
    await throughBreaker('plugin:shop', 'https://api.example.com', answering, { timeoutMs: 10_000 })
    await throughBreaker('payments', MOLLIE, answering, { timeoutMs: 10_000 })
    expect(recorded).toEqual([{ name: 'plugin:shop', limit: 50 }, undefined])
  })

  it('fails open when the shared breakers do not answer: this container keeps its own', async () => {
    const unreachable = () => Promise.reject(new Error('Redis is not connected'))
    const down: Breakers = { admit: unreachable, record: unreachable, list: unreachable, reset: unreachable }
    useBreakers(down)
    await expect(throughBreaker('email', 'https://api.brevo.com', answering, { timeoutMs: 15_000 })).resolves.toBeInstanceOf(Response)
    await openIt('email', 'https://api.brevo.com')
    await expect(throughBreaker('email', 'https://api.brevo.com', answering, { timeoutMs: 15_000 })).rejects.toMatchObject({ reason: 'open' })
  })

  it('finds an open breaker in an error\'s causes, and turns it into UNAVAILABLE for a request', async () => {
    await openIt()
    const open = openBreakerIn(await throughBreaker('payments', MOLLIE, answering, { timeoutMs: 10_000 }).catch((error: unknown) => error))!
    const wrapped = new Error('the shop could not start the payment', { cause: open })
    expect(openBreakerIn(wrapped)).toBe(open)
    expect(openBreakerIn(new Error('other'))).toBeNull()
    const unavailable = breakerUnavailable(open, { key: 'payments.errors.unavailable', message: 'Payments are not available just now.' })
    expect(unavailable).toMatchObject({ code: 'UNAVAILABLE', key: 'payments.errors.unavailable', params: { host: 'api.mollie.com' } })
    expect(openBreakerIn(unavailable)).toBe(open)
  })
})
