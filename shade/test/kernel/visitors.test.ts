import { describe, expect, it } from 'vitest'
import { createVault } from '../../kernel/vault.ts'
import { isBot, primaryLanguage, visitorKey } from '../../kernel/visitors.ts'

const ctx = { vault: createVault('a-test-secret-that-is-long-enough-to-use') }

describe('visitor keys', () => {
  it('gives one address the same key for one purpose, and never the address itself', () => {
    const key = visitorKey(ctx, 'commerce.unpaid', '203.0.113.1')
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    expect(visitorKey(ctx, 'commerce.unpaid', ' 203.0.113.1 ')).toBe(key)
    expect(visitorKey(ctx, 'commerce.unpaid', '203.0.113.2')).not.toBe(key)
    expect(key).not.toContain('203.0.113.1')
  })

  it('mixes in the purpose and the day, so keys of one address do not match across them', () => {
    const ip = '2001:db8::1'
    expect(visitorKey(ctx, 'commerce.unpaid', ip)).not.toBe(visitorKey(ctx, 'appointments.bookings', ip))
    expect(visitorKey(ctx, 'commerce.unpaid', ip)).not.toBe(ctx.vault.hash(ip))
    const monday = visitorKey(ctx, 'analytics', ip, { day: '2026-11-16' })
    expect(monday).not.toBe(visitorKey(ctx, 'analytics', ip, { day: '2026-11-17' }))
    expect(monday).not.toBe(visitorKey(ctx, 'analytics', ip))
    expect(visitorKey(ctx, 'analytics', '2001:DB8::1', { day: '2026-11-16' })).toBe(monday)
  })

  it('is null without an address or a vault, so the caller skips its check', () => {
    expect(visitorKey(ctx, 'commerce.unpaid', null)).toBeNull()
    expect(visitorKey(ctx, 'commerce.unpaid', '  ')).toBeNull()
    expect(visitorKey({}, 'commerce.unpaid', '203.0.113.1')).toBeNull()
  })

  it('refuses a purpose or a day that is not one', () => {
    expect(() => visitorKey(ctx, '', '203.0.113.1')).toThrow(/purpose/)
    expect(() => visitorKey(ctx, 'Commerce|unpaid', '203.0.113.1')).toThrow(/purpose/)
    expect(() => visitorKey(ctx, 'analytics', '203.0.113.1', { day: '16-11-2026' })).toThrow(/day/)
  })
})

describe('bots', () => {
  it('knows crawlers, previews, monitors and HTTP libraries, and a missing user agent', () => {
    for (const agent of ['Googlebot/2.1', 'facebookexternalhit/1.1', 'curl/8.4', 'python-requests/2.31', 'HeadlessChrome/120', 'UptimeMonitor', '', null, undefined]) {
      expect(isBot(agent), String(agent)).toBe(true)
    }
  })

  it('lets people\'s browsers through', () => {
    expect(isBot('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36')).toBe(false)
    expect(isBot('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe(false)
  })
})

describe('primary languages', () => {
  it('takes the primary code of a tag or of an Accept-Language header', () => {
    expect(primaryLanguage('en-GB')).toBe('en')
    expect(primaryLanguage('nl_BE')).toBe('nl')
    expect(primaryLanguage('DE')).toBe('de')
    expect(primaryLanguage('de-DE,de;q=0.9,en;q=0.8')).toBe('de')
    expect(primaryLanguage('fil')).toBe('fil')
  })

  it('is empty for what is not a language', () => {
    for (const tag of ['', null, undefined, '*', '12', 'english', '-']) expect(primaryLanguage(tag)).toBe('')
  })
})
