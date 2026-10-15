import { describe, expect, it } from 'vitest'
import { isInternalAddress, postWebhook } from './webhooks'

const answering = (status: number) => (async () => new Response('', { status })) as unknown as typeof fetch
const publicHost = async () => ['203.0.113.10']

describe('postWebhook', () => {
  it('posts and reports the status only', async () => {
    expect(await postWebhook('https://deploy.example/hook', { allowInternal: false, fetch: answering(200), resolve: publicHost })).toEqual({ ok: true, status: 200, error: null })
    expect(await postWebhook('https://deploy.example/hook', { allowInternal: false, fetch: answering(500), resolve: publicHost })).toEqual({ ok: false, status: 500, error: 'The webhook answered 500' })
  })

  it('does not follow a redirect, which could lead inside the network', async () => {
    let redirect: RequestRedirect | undefined
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      redirect = init.redirect
      return new Response('', { status: 302, headers: { location: 'http://169.254.169.254/' } })
    }) as unknown as typeof fetch
    const result = await postWebhook('https://deploy.example/hook', { allowInternal: false, fetch: fetchImpl, resolve: publicHost })
    expect(redirect).toBe('manual')
    expect(result).toMatchObject({ ok: false, status: 302 })
  })

  it('refuses addresses inside the server\'s own network unless allowed', async () => {
    let called = 0
    const fetchImpl = (async () => {
      called++
      return new Response('', { status: 200 })
    }) as unknown as typeof fetch
    for (const url of ['http://169.254.169.254/latest', 'http://127.0.0.1:4000/', 'http://[::1]/', 'http://10.0.0.5/']) {
      expect(await postWebhook(url, { allowInternal: false, fetch: fetchImpl })).toMatchObject({ ok: false, status: null })
    }
    expect(await postWebhook('http://coolify/deploy', { allowInternal: false, fetch: fetchImpl, resolve: async () => ['172.18.0.4'] })).toMatchObject({ ok: false })
    expect(called).toBe(0)
  })

  it('allows an internal address for the site runner\'s /rebuild only', async () => {
    const urls: string[] = []
    const fetchImpl = (async (url: string) => {
      urls.push(url)
      return new Response('', { status: 202 })
    }) as unknown as typeof fetch
    const container = async () => ['172.18.0.4']
    // The own site's rebuild webhook is the site container (deployment.md).
    expect(await postWebhook('http://shade-site:8081/rebuild?token=abc', { allowInternal: 'rebuild', fetch: fetchImpl, resolve: container })).toMatchObject({ ok: true })
    expect(await postWebhook('http://10.0.0.5:8081/rebuild', { allowInternal: 'rebuild', fetch: fetchImpl })).toMatchObject({ ok: true })
    // Any other path must be a public address, like a frontend's webhook.
    for (const url of ['http://shade-site:8081/', 'http://shade-site:8081/health', 'http://shade-site:8081/rebuild/', 'http://shade-site:8081/rebuilds', 'http://shade-site:8081/rebuild/../admin', 'http://169.254.169.254/latest/meta-data']) {
      expect(await postWebhook(url, { allowInternal: 'rebuild', fetch: fetchImpl, resolve: container }), url).toEqual({ ok: false, status: null, error: 'The webhook points into the server’s own network, which is not allowed here' })
    }
    expect(urls).toEqual(['http://shade-site:8081/rebuild?token=abc', 'http://10.0.0.5:8081/rebuild'])
    // A public builder (another host's deploy webhook) may have any path.
    expect(await postWebhook('https://coolify.example/api/v1/deploy?uuid=1', { allowInternal: 'rebuild', fetch: fetchImpl, resolve: publicHost })).toMatchObject({ ok: true })
  })

  it('refuses other schemes', async () => {
    expect(await postWebhook('file:///etc/passwd', { allowInternal: 'rebuild', fetch: answering(200) })).toMatchObject({ ok: false, status: null })
  })
})

describe('isInternalAddress', () => {
  it('knows private, loopback, link-local and mapped addresses', () => {
    for (const ip of ['10.1.2.3', '172.20.0.1', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) expect(isInternalAddress(ip), ip).toBe(true)
    for (const ip of ['203.0.113.10', '8.8.8.8', '2001:db8::1']) expect(isInternalAddress(ip), ip).toBe(false)
  })
})
