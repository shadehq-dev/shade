import { describe, expect, it } from 'vitest'
import { scrub } from '../../kernel/scrub.ts'

/*
 * `scrub` (decision 0019 point 2; decision 0019 point 11.6): what may be personal or secret leaves no log line and no
 * error-log sample. Email addresses in particular in any script, as the instances serve the Dutch and European market
 * (decision 0018). Its other rules are also covered through the logger (`log.test.ts`) and the error log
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
})
