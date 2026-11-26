import { describe, expect, it } from 'vitest'
import { scrub } from '../../kernel/scrub.ts'

/*
 * `scrub` (decision 0018 point 2; decision 0018 point 11.6): what may be personal or secret leaves no log line and no
 * error-log sample. Email addresses in particular in any script, as the instances serve the Dutch and European market
 * (decision 0017). Its other rules are also covered through the logger (`log.test.ts`) and the error log
 * (`fingerprint.test.ts`).
 */

describe('scrub', () => {
  it('takes out email addresses with letters beyond ASCII, in the local part and the domain', () => {
    expect(scrub('mail jan@müller.de and anna@bäckerei-schmidt.nl now', 200)).toBe('mail [email] and [email] now')
    // An umlaut in the local part: nothing of the address is left, not even its start.
    expect(scrub('from jörg@example.de', 200)).toBe('from [email]')
    expect(scrub('to zoë.dubois+shop@exemple.fr', 200)).toBe('to [email]')
    expect(scrub('пример@пример.рф and δοκιμή@παράδειγμα.ελ', 200)).toBe('[email] and [email]')
    // An IDN written in its ASCII form, and a plain address.
    expect(scrub('info@xn--mller-kva.de, eva@example.org', 200)).toBe('[email], [email]')
  })

  it('leaves words with letters beyond ASCII alone when they are no address', () => {
    expect(scrub('Jörg heeft de bestelling van café Müller geannuleerd', 200)).toBe('Jörg heeft de bestelling van café Müller geannuleerd')
    expect(scrub('@müller and jörg@', 200)).toBe('@müller and jörg@')
  })

  it('cuts to the length given, after scrubbing', () => {
    expect(scrub('jörg@example.de failed', 10)).toBe('[email] fa')
  })

  it('leaves the default level as it was: long numbers, IBANs and UUIDs stay unless strict', () => {
    const text = 'call 0612345678, NL91ABNA0417164300, 0b5c2d8e-1f3a-4b6c-9d7e-2a1b3c4d5e6f'
    expect(scrub(text, 200)).toBe(text)
    expect(scrub(text, 200, { strict: true })).toBe('call [number:10], [iban], [id]')
  })

  it('applies the default rules under strict too, and cuts to the maximum after hiding', () => {
    expect(scrub('jan@example.nl rang 06-12345678', 200, { strict: true })).toBe('[email] rang [number:10]')
    expect(scrub('0612345678 and more text', 11, { strict: true })).toBe('[number:10]')
  })

  // The strict level (decision 0002 batch ES4, from error forwarding's plan ER3b): what a developer still sees, and what never leaves.
  const cases: [string, string, string][] = [
    // Kept: when something happened.
    ['an ISO date', 'due 2026-11-17', 'due 2026-11-17'],
    ['an ISO timestamp in UTC', 'at 2026-11-17T10:15:00Z', 'at 2026-11-17T10:15:00Z'],
    ['an ISO timestamp with fractions and a zone', 'at 2026-11-17T10:15:00.250+01:00 then', 'at 2026-11-17T10:15:00.250+01:00 then'],
    ['a date with a time after a space', 'at 2026-11-17 10:15', 'at 2026-11-17 10:15'],
    ['a compact date', 'batch 20261117', 'batch 20261117'],
    ['the oldest year kept', 'since 1970-01-01', 'since 1970-01-01'],
    ['Unix seconds', 'expires 1731850000', 'expires 1731850000'],
    ['Unix milliseconds', 'at 1731850000123', 'at 1731850000123'],
    ['a date right after a short number', 'try 3 2026-11-17', 'try 3 2026-11-17'],
    ['a date beside a hidden number', 'order 123456789 on 2026-11-17', 'order [number:9] on 2026-11-17'],
    // Hidden, with how many digits it had.
    ['an invoice series', 'invoice 2026-0001', 'invoice [number:8]'],
    ['a mobile number with separators', 'call 06-12345678', 'call [number:10]'],
    ['a mobile number without', 'call 0612345678', 'call [number:10]'],
    ['an international number', 'call +31 6 12345678', 'call [number:11]'],
    ['an international number that looks like Unix seconds', 'call +1731850000', 'call [number:10]'],
    ['a BSN', 'bsn 123456782', 'bsn [number:9]'],
    ['a BSN with dots', 'bsn 123.456.782', 'bsn [number:9]'],
    ['a customer number of 9 digits', 'customer 204518873', 'customer [number:9]'],
    ['an IBAN', 'iban NL91ABNA0417164300', 'iban [iban]'],
    ['a UUID', 'id 0b5c2d8e-1f3a-4b6c-9d7e-2a1b3c4d5e6f', 'id [id]'],
    ['a date that does not exist', 'on 2026-02-30', 'on [number:8]'],
    ['a year before 1970', 'born 1956-04-02', 'born [number:8]'],
    ['a compact non-date', 'ref 20261341', 'ref [number:8]'],
    ['a date joined to more digits', 'ref 2026-11-17-0042', 'ref [number:12]'],
    ['ten digits not starting with 1', 'ref 2731850000', 'ref [number:10]'],
    ['Unix seconds before 2001', 'ref 0931850000', 'ref [number:10]'],
    ['Unix seconds joined to more digits', 'ref 1731850000 12', 'ref [number:12]'],
    ['twelve digits', 'ref 173185000012', 'ref [number:12]']
  ]
  for (const [what, text, expected] of cases) {
    it(`keeps dates and Unix timestamps, hides numbers by their length: ${what}`, () => {
      expect(scrub(text, 1000, { strict: true })).toBe(expected)
    })
  }

  it('reads long runs of digits, separators and dates in linear time', () => {
    const runs = ['1'.repeat(200_000), '1-'.repeat(100_000), '2026-11-17 '.repeat(20_000), '1 '.repeat(100_000) + 'x', '+'.repeat(100_000) + '1']
    for (const run of runs) {
      const start = performance.now()
      scrub(run, Infinity, { strict: true })
      expect(performance.now() - start, run.slice(0, 12)).toBeLessThan(500)
    }
  })
})
