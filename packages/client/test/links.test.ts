import { describe, expect, it } from 'vitest'
import { ShadeApiError } from '@shadestack/core/sdk'
import { linkFromAddress, peekLink, redeemLink } from '../src/links.ts'

/** A fetch that records what it was asked and answers a new `answer()` each time. */
function recording(answer: () => Response) {
  const calls: { url: string, init: RequestInit }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer()
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

const view = { status: 'open', language: 'en', title: 'Cancel booking', text: ['Cancel it?'], action: { button: 'Cancel' } }
const link = { owner: 'bookings', purpose: 'booking-cancel', token: 'abc' }

describe('signed links on a frontend\'s own page (decision 0055 point 7.8)', () => {
  it('reads the link from the page\'s address', () => {
    expect(linkFromAddress('https://www.example.org/links?owner=bookings&purpose=booking-cancel&token=abc')).toEqual(link)
    expect(linkFromAddress('/links?owner=bookings&purpose=booking-cancel&token=abc')).toEqual(link)
    expect(linkFromAddress('https://www.example.org/links?owner=bookings')).toBeNull()
  })

  it('asks what a link shows and uses it, with the token in a POST body and no cookie', async () => {
    const { calls, fetch } = recording(() => Response.json(view))
    expect(await peekLink(link, { fetch, baseUrl: 'https://api.example.org/' })).toEqual(view)
    expect(calls[0]!.url).toBe('https://api.example.org/api/v1/account/links/peek')
    expect(calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer' })
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual(link)
    await redeemLink(link, '2026-11-20T09:00:00.000Z', { fetch })
    expect(calls[1]!.url).toBe('/api/v1/account/links/redeem')
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ ...link, choice: '2026-11-20T09:00:00.000Z' })
  })

  it('throws SHADE\'s error for an answer that is not 2xx', async () => {
    const { fetch } = recording(() => Response.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, { status: 429 }))
    await expect(peekLink(link, { fetch })).rejects.toBeInstanceOf(ShadeApiError)
  })
})
