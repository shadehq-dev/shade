import { afterEach, describe, expect, it, vi } from 'vitest'
import { reportErrors } from './errors'

/** A browser window as far as reportErrors uses it: events, the page's address and fetch. */
function fakeWindow(href = 'https://example.org/winkel/fiets?email=ann@example.org#top') {
  const target = new EventTarget() as EventTarget & { location: URL, fetch: typeof fetch }
  target.location = new URL(href)
  vi.stubGlobal('window', target)
  return target
}

function errorEvent(error: unknown, message = '') {
  return Object.assign(new Event('error'), { error, message })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('reportErrors (decision 0054)', () => {
  it('does nothing until the site turns it on, and nothing outside a browser', () => {
    const calls: unknown[] = []
    const fetch = (async (...args: unknown[]) => {
      calls.push(args)
      return new Response(null, { status: 204 })
    }) as typeof globalThis.fetch
    // Not in a browser: no window, nothing listens.
    expect(reportErrors({ visitorUrl: 'https://admin.example.org', fetch })()).toBeUndefined()
    const page = fakeWindow()
    reportErrors({ visitorUrl: 'https://admin.example.org', enabled: false, fetch })
    page.dispatchEvent(errorEvent(new Error('Kapot')))
    expect(calls).toEqual([])
  })

  it('sends uncaught errors and rejections with the path only, without cookies, each once and at most a few', async () => {
    const page = fakeWindow()
    const sent: { url: string, init: RequestInit }[] = []
    const stop = reportErrors({
      visitorUrl: 'https://admin.example.org/',
      maxPerPage: 2,
      fetch: (async (url: string, init: RequestInit) => {
        sent.push({ url, init })
        return new Response(null, { status: 204 })
      }) as typeof fetch
    })
    page.dispatchEvent(errorEvent(new TypeError('x is undefined')))
    page.dispatchEvent(errorEvent(new TypeError('x is undefined')))
    page.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'no answer' }))
    page.dispatchEvent(errorEvent(new Error('third different one')))
    expect(sent).toHaveLength(2)
    expect(sent[0]!.url).toBe('https://admin.example.org/api/v1/visitor/errors')
    expect(sent[0]!.init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true })
    const body = JSON.parse(String(sent[0]!.init.body)) as Record<string, string>
    expect(body).toMatchObject({ name: 'TypeError', message: 'x is undefined', path: '/winkel/fiets' })
    expect(String(sent[0]!.init.body)).not.toContain('ann@example.org')
    expect(JSON.parse(String(sent[1]!.init.body))).toMatchObject({ name: 'Error', message: 'no answer' })

    stop()
    page.dispatchEvent(errorEvent(new Error('after stopping')))
    expect(sent).toHaveLength(2)
  })
})
