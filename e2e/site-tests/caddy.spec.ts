import { expect, test, type APIRequestContext } from '@playwright/test'
import { RUNNER_PORT, STATIC_PORT } from '../site-images'

// What the site's Docker images answer through their Caddy configurations (apps/site/Caddyfile and
// Caddyfile.runner). Only with SITE_IMAGES=1, when site-server.ts has built and started them (CI does).
test.skip(process.env.SITE_IMAGES !== '1', 'SITE_IMAGES=1 builds the site images')

const images = [
  { name: 'static', url: `http://localhost:${STATIC_PORT}` },
  { name: 'runner', url: `http://localhost:${RUNNER_PORT}` }
]

const get = (request: APIRequestContext, url: string) => request.get(url, { maxRedirects: 0 })

for (const image of images) {
  test.describe(`the ${image.name} image`, () => {
    test('serves pages with the security headers, revalidating, and assets for a year', async ({ request }) => {
      const home = await get(request, `${image.url}/`)
      expect(home.status()).toBe(200)
      expect(home.headers()).toMatchObject({
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'x-frame-options': 'SAMEORIGIN',
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'cache-control': 'public, max-age=0, must-revalidate'
      })
      expect(home.headers()).not.toHaveProperty('server')
      const html = await home.text()
      expect(html).toContain('http-equiv="content-security-policy"')

      const asset = /\/_astro\/[^"']+\.(?:css|js)/.exec(html)?.[0]
      expect(asset).toBeTruthy()
      expect((await get(request, `${image.url}${asset}`)).headers()['cache-control']).toBe('public, max-age=31536000, immutable')
      const media = /\/media\/[^"' ,)]+\.(?:png|webp|avif|woff2)/.exec(html)?.[0]
      expect(media).toBeTruthy()
      const file = await get(request, `${image.url}${media}`)
      expect(file.status()).toBe(200)
      expect(file.headers()['cache-control']).toBe('public, max-age=31536000, immutable')
    })

    test('finds pages without .html and sends old addresses on with a real redirect', async ({ request }) => {
      expect((await get(request, `${image.url}/over-ons`)).status()).toBe(200)
      for (const old of ['/team', '/caf%C3%A9']) {
        const answer = await get(request, `${image.url}${old}`)
        expect(answer.status()).toBe(301)
        expect(answer.headers().location).toBe('/over-ons')
      }
      // The rules file itself is not served.
      expect((await get(request, `${image.url}/redirects.caddy`)).status()).toBe(404)
    })

    test('answers unknown addresses with the not-found page of their language', async ({ request }) => {
      const dutch = await get(request, `${image.url}/bestaat-niet`)
      expect(dutch.status()).toBe(404)
      expect(await dutch.text()).toContain('<html lang="nl"')
      const english = await get(request, `${image.url}/en/does-not-exist`)
      expect(english.status()).toBe(404)
      expect(await english.text()).toContain('<html lang="en"')
    })

    test('passes visitor routes to the CMS under the site\'s own address', async ({ request }) => {
      // An answer of the CMS's visitor API (JSON), not the site's not-found page.
      for (const path of ['/api/v1/visitor/no-such-route', '/api/visitor/no-such-route']) {
        const answer = await get(request, `${image.url}${path}`)
        expect(answer.headers()['content-type']).toContain('application/json')
      }
    })
  })
}

test('the static image has no drafts; the runner sends /preview to its Node server', async ({ request }) => {
  expect((await get(request, `http://localhost:${STATIC_PORT}/preview`)).status()).toBe(404)
  // Without a signed link the Node server refuses, in its own words (not Caddy's not-found page).
  const preview = await get(request, `http://localhost:${RUNNER_PORT}/preview`)
  expect(await preview.text()).not.toContain('<html lang="nl"')
  expect(preview.status()).toBeLessThan(500)
})
