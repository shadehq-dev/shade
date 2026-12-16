import { describe, expect, it } from 'vitest'
import { cleanPath, describeError, fingerprint, normaliseMessage, scrub, topFrames } from '../../../../../modules/errors/errors/server/fingerprint.ts'

const v8 = (file: string, line: number) => [
  'TypeError: Cannot read properties of undefined (reading \'id\')',
  `    at loadOrder (${file}:${line}:17)`,
  `    at async handler (/app/apps/api/dist/server.mjs:${line + 40}:5)`,
  '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)'
].join('\n')

describe('fingerprints (decision 0018)', () => {
  it('groups the same error across deploys: no line numbers, hosts, folders or build hashes', () => {
    const before = fingerprint({ source: 'api', name: 'TypeError', message: 'Cannot read properties of undefined (reading \'id\')', stack: v8('/srv/old/app/orders-3fa9b2c1.mjs', 10) })
    const after = fingerprint({ source: 'api', name: 'TypeError', message: 'Cannot read properties of undefined (reading \'name\')', stack: v8('/srv/new/app/orders-9d8e7f6a.mjs', 52) })
    expect(after).toBe(before)
    expect(topFrames(v8('/srv/app/orders-3fa9b2c1.mjs', 10))).toEqual(['loadOrder@app/orders.*.mjs', 'handler@dist/server.mjs'])
  })

  it('keeps different errors, sources and plugins apart', () => {
    const base = { source: 'api', name: 'TypeError', message: 'x', stack: v8('/app/a.mjs', 1) }
    expect(fingerprint({ ...base, name: 'RangeError' })).not.toBe(fingerprint(base))
    expect(fingerprint({ ...base, stack: v8('/app/b.mjs', 1) })).not.toBe(fingerprint(base))
    expect(fingerprint({ ...base, source: 'job' })).not.toBe(fingerprint(base))
    expect(fingerprint({ ...base, source: 'hook', plugin: 'shop' })).not.toBe(fingerprint({ ...base, source: 'hook', plugin: 'agenda' }))
  })

  it('reads browser stacks too, and groups an error without frames by its message without ids and numbers', () => {
    expect(topFrames('render@https://example.org/_astro/page.a1b2c3d4.js:1:200\n@https://example.org/_astro/page.a1b2c3d4.js:1:900')).toEqual(['render@_astro/page.*.js', '?@_astro/page.*.js'])
    expect(normaliseMessage('Order 3fa85f64-5717-4562-b3fc-2c963f66afa6 failed after 3 tries for "ann"')).toBe('Order <id> failed after <n> tries for <value>')
    const one = fingerprint({ source: 'site', name: 'Error', message: 'Timeout after 3000 ms', stack: null })
    expect(fingerprint({ source: 'site', name: 'Error', message: 'Timeout after 5000 ms', stack: null })).toBe(one)
  })
})

describe('what the log keeps (decision 0018)', () => {
  it('takes out email addresses, IP addresses, tokens and query strings', () => {
    const text = 'duplicate key for ann.de.vries+shop@example.org from 203.0.113.7 and 2001:db8::8a2e:370:7334 '
      + 'at https://admin.example.org/api/v1/content/site?token=shd_abcdef123&email=bob@example.org (Bearer abc.def.ghi) shd_secret_value'
    const out = scrub(text, 1000)
    expect(out).not.toMatch(/ann\.de\.vries|bob@|203\.0\.113\.7|2001:db8|shd_|abc\.def\.ghi|token=/)
    expect(out).toContain('[email]')
    expect(out).toContain('[ip]')
    expect(out).toContain('https://admin.example.org/api/v1/content/site')
    expect(out).toContain('Bearer [token]')
  })

  it('takes out credentials in URLs, basic credentials and payment providers\' keys', () => {
    const url = scrub('connect ECONNREFUSED postgres://shade:geheim-wachtwoord@db.internal:5432/shade and https://ann@example.org/feed', 1000)
    expect(url).toBe('connect ECONNREFUSED postgres://[credentials]@db.internal:5432/shade and https://[credentials]@example.org/feed')
    expect(url).not.toMatch(/geheim|shade:|ann@/)
    expect(scrub('Authorization: Basic dXNlcjpwYXNzd29yZA== refused', 100)).toBe('Authorization: Basic [token] refused')
    expect(scrub('basic YWRtaW46c2VjcmV0', 100)).toBe('basic [token]')
    // A plain word after "Basic" stays.
    expect(scrub('Basic configuration failed', 100)).toBe('Basic configuration failed')
    const keys = 'Mollie live_dHar4XY7LxsDOtmnkVtjNVWXLSlXsM test_8xNg3kVtjNVWXLSlXsMdH and Stripe sk_live_51HxAbCdEfGhIjKlMnOp sk_test_4eC39HqLyjWDarjtT1zdp7dc pk_test_TYooMQauvdEDq54NiTphI7jx'
    const out = scrub(keys, 1000)
    expect(out).toBe('Mollie [token] [token] and Stripe [token] [token] [token]')
    // Words that merely start like a key stay: a test's name, a short id.
    expect(scrub('test_fixtures live_id', 100)).toBe('test_fixtures live_id')
  })

  it('keeps a stack frame\'s line, a path without its query string and hash, and cuts long texts', () => {
    expect(scrub('    at f (https://example.org/app.js?v=3:10:2)', 100)).toBe('    at f (https://example.org/app.js:10:2)')
    expect(cleanPath('/winkel/bestelling?email=ann@example.org#betaling')).toBe('/winkel/bestelling')
    expect(cleanPath('/account/ann@example.org')).toBe('/account/[email]')
    expect(scrub('x'.repeat(50), 10)).toHaveLength(10)
  })

  it('describes whatever was thrown', () => {
    expect(describeError(new RangeError('too far'))).toMatchObject({ name: 'RangeError', message: 'too far' })
    expect(describeError('plain text')).toEqual({ name: 'NonError', message: 'plain text', stack: null })
    expect(describeError({ message: 'from a worker', name: 'WorkerError' })).toMatchObject({ name: 'WorkerError', message: 'from a worker' })
    expect(describeError({ code: 7 })).toEqual({ name: 'NonError', message: '{"code":7}', stack: null })
  })
})
