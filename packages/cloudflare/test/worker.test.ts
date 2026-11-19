import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import worker, { forwardTargets, handle, type ShadeWorkerEnv } from '../src/worker.ts'

/** An assets binding that answers every path with `static <path>`, and remembers what it was asked. */
function assets() {
  const asked: string[] = []
  return { asked, binding: { fetch: async (request: Request) => (asked.push(new URL(request.url).pathname), new Response(`static ${new URL(request.url).pathname}`)) } }
}

const env = (more: Partial<ShadeWorkerEnv> = {}): ShadeWorkerEnv => ({ ASSETS: assets().binding, ...more })

describe('the Worker (plan FK1)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('serves every other path from the static files, the island route too (it runs on the instance), without asking SHADE', async () => {
    const files = assets()
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect(await (await worker.fetch(new Request('https://site.example/en/over-ons/'), env({ ASSETS: files.binding }))).text()).toBe('static /en/over-ons/')
    expect(await (await handle(new Request('https://site.example/shade-island?island=x', { headers: { cookie: 'shade_account.session_token=s' } }), env({ ASSETS: files.binding }))).text()).toBe('static /shade-island')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('leaves the account API off by default: 404 with the site\'s headers, nothing sent anywhere', async () => {
    const files = assets()
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    for (const path of ['/api/v1/account/session', '/_server-islands/Account']) {
      const response = await handle(new Request(`https://site.example${path}`, { headers: { cookie: 'shade_account.session_token=s' } }), env({ ASSETS: files.binding }))
      expect(response.status, path).toBe(404)
      expect([response.headers.get('cache-control'), response.headers.get('x-frame-options')]).toEqual(['no-store', 'SAMEORIGIN'])
    }
    expect(fetcher).not.toHaveBeenCalled()
    expect(files.asked).toEqual([])
  })

  it('forwards the account API to ACCOUNT_API_URL when switched on, with the proxy secret and Cloudflare\'s visitor address', async () => {
    const fetcher = vi.fn(async (_input: URL | RequestInfo, _init?: RequestInit) => new Response('{}', { headers: { 'set-cookie': 'shade_account.session_token=t; Path=/' } }))
    vi.stubGlobal('fetch', fetcher)
    const request = new Request('https://www.example.org/api/v1/account/account?x=1', { headers: { 'cf-connecting-ip': '203.0.113.7', 'x-shade-client-ip': '198.51.100.4', 'cookie': 'shade_account.session_token=s' } })
    const response = await handle(request, env({ ACCOUNT_API_URL: 'https://api.example.org/ignored/path', SHADE_PROXY_SECRET: 'test-proxy-secret-0123456789abcdef' }))
    expect(response.headers.get('set-cookie')).toBe('shade_account.session_token=t; Path=/')
    const [url, init] = fetcher.mock.calls[0]!
    const sent = new Headers(init?.headers)
    expect(String(url)).toBe('https://api.example.org/api/v1/account/account?x=1')
    expect([sent.get('x-shade-proxy-secret'), sent.get('x-shade-client-ip'), sent.get('x-forwarded-host'), sent.get('cookie')]).toEqual(['test-proxy-secret-0123456789abcdef', '203.0.113.7', 'www.example.org', 'shade_account.session_token=s'])
  })

  it('answers 500 and says why in its log for a ACCOUNT_API_URL that is not an http(s) address', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const response = await handle(new Request('https://site.example/api/v1/account/account'), env({ ACCOUNT_API_URL: 'ftp://api.example.org' }))
    expect([response.status, await response.text(), response.headers.get('x-content-type-options')]).toEqual([500, '', 'nosniff'])
    expect(log).toHaveBeenCalledWith('[shade] forwarding:', expect.stringMatching(/ACCOUNT_API_URL must be an http\(s\) address/))
  })
})

describe('forwardTargets', () => {
  it('is off when ACCOUNT_API_URL is unset or empty, the origin when set, and throws for anything else', () => {
    expect(forwardTargets({})).toEqual({})
    expect(forwardTargets({ ACCOUNT_API_URL: ' ' })).toEqual({})
    expect(forwardTargets({ ACCOUNT_API_URL: 'https://api.example.org/x' })).toEqual({ accountApiUrl: 'https://api.example.org' })
    expect(() => forwardTargets({ ACCOUNT_API_URL: 'api.example.org' })).toThrow(/not an address/)
  })
})

describe('the wrangler.jsonc template', () => {
  it('runs the Worker first only for the account API, keeps the forwarding off, and holds no secret', async () => {
    const text = await readFile(new URL('../template/wrangler.jsonc', import.meta.url), 'utf8')
    // JSONC: whole-line comments only, so dropping them leaves JSON.
    const config = JSON.parse(text.split('\n').filter(line => !line.trim().startsWith('//')).join('\n')) as { main: string, assets: Record<string, unknown>, vars?: Record<string, string> }
    expect(config.main).toBe('worker.ts')
    expect(config.assets).toEqual({ directory: 'dist/client', binding: 'ASSETS', not_found_handling: '404-page', html_handling: 'drop-trailing-slash', run_worker_first: ['/api/v1/account/*'] })
    expect(config.vars ?? {}).toEqual({})
    expect(text).not.toMatch(/"SHADE_PROXY_SECRET"\s*:/)
  })
})
