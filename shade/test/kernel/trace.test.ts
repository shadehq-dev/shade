import { afterEach, describe, expect, it } from 'vitest'
import { currentTraceParent, currentTraceId, isTracing, parseTraceParent, safeAttributes, span, trace, traceFor } from '../../kernel/trace.ts'
import { recordSpans } from '../testing/trace.ts'

/*
 * The trace port (decision 0018 point 11.3): nothing without a driver; with one, spans nest, `traceparent` is honoured only
 * where the operator trusts the proxy, and a plugin's attributes are scrubbed.
 */

const VALID = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

describe('the trace port without a driver', () => {
  it('runs the work and nothing more', async () => {
    expect(isTracing()).toBe(false)
    expect(await span('anything', { a: 1 }, async (current) => {
      current.set('late', 'value')
      current.rename('other')
      current.fail('x')
      return 42
    })).toBe(42)
    expect(await trace('x', () => 'plain')).toBe('plain')
    expect(currentTraceId()).toBeUndefined()
    expect(currentTraceParent()).toBeUndefined()
  })

  it('passes a throw on', async () => {
    await expect(span('fails', {}, () => {
      throw new Error('no')
    })).rejects.toThrow('no')
  })
})

describe('parseTraceParent (W3C trace context)', () => {
  it('reads a valid header only where the proxy is trusted', () => {
    expect(parseTraceParent(VALID, true)).toEqual({ traceId: '4bf92f3577b34da6a3ce929d0e0e4736', spanId: '00f067aa0ba902b7', flags: 1 })
    expect(parseTraceParent(VALID, false)).toBeUndefined()
  })

  it.each([
    ['too short', '00-4bf92f35-00f067aa0ba902b7-01'],
    ['upper case', '00-4BF92F3577B34DA6A3CE929D0E0E4736-00f067aa0ba902b7-01'],
    ['another version', '01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'],
    ['an all-zero trace id', '00-00000000000000000000000000000000-00f067aa0ba902b7-01'],
    ['an all-zero span id', '00-4bf92f3577b34da6a3ce929d0e0e4736-0000000000000000-01'],
    ['text after it', `${VALID}\nX-Injected: 1`],
    ['text in it', '00-4bf92f3577b34da6a3ce929d0e0e47zz-00f067aa0ba902b7-01']
  ])('refuses %s', (_name, header) => {
    expect(parseTraceParent(header, true)).toBeUndefined()
  })
})

describe('spans through the port', () => {
  let recording: ReturnType<typeof recordSpans> | undefined
  afterEach(() => recording?.restore())

  it('nests a span in the active one and gives the ids to the logger and to a job', async () => {
    recording = recordSpans()
    await span('outer', { kind: 'a' }, async () => {
      const traceId = currentTraceId()
      expect(traceId).toMatch(/^[0-9a-f]{32}$/)
      expect(currentTraceParent()).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
      await span('inner', {}, async () => {
        expect(currentTraceId()).toBe(traceId)
      })
    })
    const [outer, inner] = recording.spans
    expect(inner!.parentSpanId).toBe(outer!.spanId)
    expect(inner!.traceId).toBe(outer!.traceId)
    expect(outer!.parentSpanId).toBeUndefined()
  })

  it('marks a throw as failed and rethrows it', async () => {
    recording = recordSpans()
    await expect(span('fails', {}, () => {
      throw new Error('private text')
    })).rejects.toThrow('private text')
    expect(recording.spans[0]!.failed).toBe(true)
  })

  it('runs ctx.trace in a child span with the plugin set, and scrubs what a plugin gives', async () => {
    recording = recordSpans()
    const result = await traceFor('shop')('price check for eva@example.org', async () => 7, {
      items: 3,
      cached: true,
      note: 'sent to eva@example.org from 192.168.1.20 via https://x.test/a?token=abc',
      email: 'eva@example.org',
      authorization: 'Bearer abc',
      accountId: 'u-123',
      plugin: 'forged'
    })
    expect(result).toBe(7)
    const [recorded] = recording.spans
    expect(recorded!.name).toBe('price check for [email]')
    expect(recorded!.attributes).toEqual({ items: 3, cached: true, note: 'sent to [email] from [ip] via https://x.test/a', plugin: 'shop' })
  })
})

describe('safeAttributes', () => {
  it('keeps text, numbers and booleans, caps the count and drops the rest', () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`k${index}`, index]))
    expect(Object.keys(safeAttributes(many))).toHaveLength(20)
    expect(safeAttributes({ a: undefined, b: Number.NaN, c: { nested: true } as never, d: 'x'.repeat(500) })).toEqual({ b: 0, d: 'x'.repeat(200) })
  })
})
