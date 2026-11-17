import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { isSpam, SPAM_CHECK_RATE_LIMIT, SPAM_MIN_FILL_MS, SpamCheckFields } from '../../kernel/spam.ts'

describe('the spam check for public routes', () => {
  it('lets a person through: honeypot empty, open for 3 seconds or more', () => {
    expect(isSpam({ elapsedMs: SPAM_MIN_FILL_MS })).toBe(false)
    expect(isSpam({ website: '', elapsedMs: 60_000 })).toBe(false)
  })

  it('catches a filled-in honeypot, a post under 3 seconds and one without a fill time', () => {
    expect(isSpam({ website: 'https://spam.example', elapsedMs: 60_000 })).toBe(true)
    expect(isSpam({ elapsedMs: SPAM_MIN_FILL_MS - 1 })).toBe(true)
    expect(isSpam({})).toBe(true)
  })

  it('reads the fields the site sends, spread into a route input, and refuses bad ones', () => {
    const Input = z.object({ name: z.string(), ...SpamCheckFields })
    expect(Input.parse({ name: 'Ada', website: '', elapsedMs: 4000 })).toEqual({ name: 'Ada', website: '', elapsedMs: 4000 })
    expect(Input.safeParse({ name: 'Ada', elapsedMs: -1 }).success).toBe(false)
    expect(Input.safeParse({ name: 'Ada', website: 'x'.repeat(501) }).success).toBe(false)
  })

  it('limits a route to 5 posts per IP in 10 minutes, and cannot be changed by a plugin', () => {
    expect(SPAM_CHECK_RATE_LIMIT).toEqual({ limit: 5, windowMs: 600_000, key: 'ip' })
    expect(Object.isFrozen(SPAM_CHECK_RATE_LIMIT)).toBe(true)
  })
})
