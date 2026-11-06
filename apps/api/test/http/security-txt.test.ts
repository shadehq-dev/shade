import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../src/bootstrap/app'
import { createRuntime } from '../../src/bootstrap/runtime'
import { loadConfig } from '../../src/config'
import { DEFAULT_SECURITY_CONTACT, securityContacts, securityTxt } from '../../src/http/security-txt'

/*
 * `/.well-known/security.txt` (RFC 9116, decision 0019): the instance's contact for security reports, an
 * expiry date and the preferred languages, on every role.
 */

// postgres.js connects lazily: these requests never touch the database.
const app = (env: Record<string, string> = {}) => createApp(createRuntime(loadConfig({
  DATABASE_URL: 'postgres://test:test@127.0.0.1:1/test',
  APP_SECRET: 'x'.repeat(32),
  REDIS_URL: 'redis://:test@127.0.0.1:1',
  SHADE_API_URL: 'https://admin.example.test',
  ...env
})))

/** The fields of a security.txt, by name. */
function fields(text: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const line of text.split('\n').filter(Boolean)) {
    const [, name, value] = /^([A-Za-z-]+): (.+)$/.exec(line) ?? []
    if (!name || !value) throw new Error(`Not a field: ${line}`)
    ;(out[name] ??= []).push(value)
  }
  return out
}

describe('security.txt', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is served on every role as plain text, with RG Digital\'s contact by default', async () => {
    for (const role of ['all', 'admin', 'public']) {
      const response = await app({ SHADE_API_ROLE: role }).request('/.well-known/security.txt')
      expect(response.status, role).toBe(200)
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      const found = fields(await response.text())
      expect(found.Contact).toEqual([DEFAULT_SECURITY_CONTACT])
      expect(found['Preferred-Languages']).toEqual(['nl, en'])
      expect(found.Canonical).toEqual(['https://admin.example.test/.well-known/security.txt'])
      // Required once, in the future, and less than a year and a day ahead (RFC 9116, 2.5.5).
      expect(found.Expires).toHaveLength(1)
      const expires = Date.parse(found.Expires![0]!)
      expect(expires).toBeGreaterThan(Date.now() + 360 * 24 * 3600_000)
      expect(expires).toBeLessThanOrEqual(Date.now() + 366 * 24 * 3600_000)
    }
  })

  it('names the instance\'s own contacts, and is canonical only at the admin\'s address', async () => {
    // The visitors' address is the site's domain, whose proxy passes on the visitor routes only: the file is not there.
    const response = await app({ SHADE_SECURITY_CONTACT: 'security@client.example, https://client.example/security', SHADE_USER_URL: 'https://www.client.example' }).request('/.well-known/security.txt')
    const found = fields(await response.text())
    expect(found.Contact).toEqual(['mailto:security@client.example', 'https://client.example/security'])
    expect(found.Canonical).toEqual(['https://admin.example.test/.well-known/security.txt'])
  })

  it('refuses a contact that is no mailto:, https: or tel: address', () => {
    expect(securityContacts('')).toEqual([DEFAULT_SECURITY_CONTACT])
    expect(securityContacts('tel:+31-20-123-4567')).toEqual(['tel:+31-20-123-4567'])
    for (const wrong of ['http://client.example/security', 'javascript:alert(1)', 'not an address', 'mailto:nobody']) {
      expect(() => securityContacts(wrong), wrong).toThrow()
    }
  })

  it('expires a year after the day it is asked for', () => {
    expect(securityTxt(['mailto:a@example.test'], new Date('2026-10-20T15:30:00Z'), 'https://admin.example.test')).toContain('Expires: 2027-10-20T00:00:00Z')
  })

  it('never serves an expired file, however long the server runs', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-20T12:00:00Z'))
    const running = app()
    vi.setSystemTime(new Date('2028-01-01T12:00:00Z'))
    const found = fields(await (await running.request('/.well-known/security.txt')).text())
    expect(found.Expires).toEqual(['2028-12-31T00:00:00Z'])
  })
})
