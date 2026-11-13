import { describe, expect, it } from 'vitest'
import { acceptRequestId, currentRequestId, newRequestId, runWithRequestId, withRequestId } from '../../kernel/log-context.ts'
import type { ServiceContext } from '../../kernel/context.ts'

describe('the request id (decision 0019 point 11.1)', () => {
  it('is known to everything a request starts, and to nothing outside it', async () => {
    expect(currentRequestId()).toBeUndefined()
    await runWithRequestId('req-a', async () => {
      await Promise.resolve()
      setTimeout(() => expect(currentRequestId()).toBe('req-a'), 0)
      expect(currentRequestId()).toBe('req-a')
      await runWithRequestId('req-b', async () => expect(currentRequestId()).toBe('req-b'))
      expect(currentRequestId()).toBe('req-a')
    })
    expect(currentRequestId()).toBeUndefined()
  })

  it('keeps an incoming id only where the proxy is trusted and the id is valid', () => {
    expect(acceptRequestId('proxy-id_1', true)).toBe('proxy-id_1')
    expect(acceptRequestId('A'.repeat(64), true)).toBe('A'.repeat(64))
    // Not trusted: a visitor can't choose it.
    expect(acceptRequestId('proxy-id_1', false)).not.toBe('proxy-id_1')
    // Trusted but not valid: too long, other characters, empty.
    for (const bad of ['A'.repeat(65), 'a b', 'a=b', 'a\nb', 'x{"level":"error"}', '', undefined, null]) {
      const id = acceptRequestId(bad, true)
      expect(id).toMatch(/^[0-9a-f-]{36}$/)
    }
    expect(newRequestId()).not.toBe(newRequestId())
  })

  it('goes on a context derived from another, which keeps its own parts', () => {
    const base = { db: {}, actor: null, via: 'cli', hooks: {} } as unknown as ServiceContext
    const derived = withRequestId(base, 'req-c')
    expect(derived.requestId).toBe('req-c')
    expect(derived.via).toBe('cli')
    expect(base.requestId).toBeUndefined()
  })
})
