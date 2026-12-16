import { afterEach, describe, expect, it, vi } from 'vitest'
import { TimeZone } from '../../../../../modules/settings/settings/shared/settings.ts'

describe('TimeZone', () => {
  afterEach(() => vi.restoreAllMocks())

  it('takes a zone this runtime knows and refuses any other', () => {
    expect(TimeZone.safeParse('Europe/Amsterdam').success).toBe(true)
    expect(TimeZone.safeParse('UTC').success).toBe(true)
    expect(TimeZone.safeParse('Mars/Olympus_Mons').success).toBe(false)
  })

  // The site's settings are read on most requests, each time with their time zone: building an Intl.DateTimeFormat for
  // it took about 5% of the API's time under load (performance review, 14 November 2026).
  it('checks a known zone with the runtime once, and an unknown one every time', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat')
    for (let i = 0; i < 3; i++) TimeZone.parse('America/Curacao')
    expect(spy.mock.calls.filter(([, options]) => options?.timeZone === 'America/Curacao')).toHaveLength(1)
    for (let i = 0; i < 2; i++) expect(TimeZone.safeParse('Venus/Maxwell').success).toBe(false)
    expect(spy.mock.calls.filter(([, options]) => options?.timeZone === 'Venus/Maxwell')).toHaveLength(2)
  })
})
