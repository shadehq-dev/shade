import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '../test.ts'
import { clientBundle, serverHtml, type Framework } from '../render-bundles.ts'
import { resolvePage, scriptJson, type RenderResult } from '../../packages/render/src/index.ts'
import { bound, el, text, tree } from '../../packages/render/src/test-helpers.ts'
import { answerServerIsland, deferServerIslands } from '../../packages/client/src/islands.ts'

/*
 * A static page's deferred server islands in a real browser (decision 0017), for Next, Nuxt and SvelteKit: each
 * framework renders the page with its islands as placeholders and hydrates it, and the islands' loader fills each from
 * the site's island route (the real `answerServerIsland`, the account API's session faked by the cookie the browser
 * sends). It must fill them for whoever is signed in, for nobody without the cookie, without a hydration mismatch, and
 * leave a placeholder the route refuses empty.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ORIGIN = 'http://render-deferred.test'
const SECRET = 'e2e-island-secret-of-at-least-32-characters'
const COOKIE = 'shade_account.session_token'

async function deferredPage(): Promise<RenderResult> {
  const greet = { id: 'greet', type: 'island', render: 'server', children: [{ id: 'if', type: 'if', condition: bound('visitor.signedIn'), then: [el('w', 'p', {}, [text('wt', bound('\'Welcome back, \' + visitor.name'))])], else: [el('s', 'a', { href: '/account' }, [text('st', 'Sign in')])] }] }
  const result = resolvePage({ tree: tree(el('h', 'header', {}, [greet as never]), el('p', 'p', {}, [text('pt', 'For everyone')])), locale: 'en', serverIslands: 'defer' })
  expect(result.issues).toEqual([])
  return deferServerIslands(result, { SHADE_ISLAND_SECRET: SECRET })
}

async function open(page: Page, framework: Framework, { signedIn, tamper = false, base = '' }: { signedIn: boolean, tamper?: boolean, base?: string }): Promise<{ messages: string[], asked: string[] }> {
  const sealed = await deferredPage()
  const results = [tamper ? JSON.parse(JSON.stringify(sealed).replace(/("data-shade-defer":")(.)/, (_, start: string, first: string) => `${start}${first === 'A' ? 'B' : 'A'}`)) : sealed]
  const body = await serverHtml(framework, results)
  const client = await clientBundle(framework)
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Deferred islands</title>
    <style>${readFileSync(join(ROOT, 'packages/render/src/render.css'), 'utf8')}</style></head>
    <body><script>window.hydrationErrors = []; window.islandErrors = []; window.shadeBase = ${JSON.stringify(base)}</script><main id="app">${body}</main>
    <script type="application/json" id="results">${scriptJson(results)}</script>
    <script type="module" src="/client.js"></script></body></html>`
  const messages: string[] = []
  const asked: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') messages.push(message.text())
  })
  page.on('pageerror', error => messages.push(error.message))
  if (signedIn) await page.context().addCookies([{ name: COOKIE, value: 'e2e', url: ORIGIN }])
  await page.route(`${ORIGIN}/**`, async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (path === '/client.js') return route.fulfill({ contentType: 'text/javascript', body: client })
    if (path === `${base.replace(/\/$/, '')}/shade-island`) {
      const headers = await request.allHeaders()
      asked.push(new URL(request.url()).origin)
      const session = async () => Response.json(headers.cookie?.includes(`${COOKIE}=e2e`) ? { account: { id: 'u1', name: 'Sam' } } : null)
      const answer = await answerServerIsland(new Request(request.url(), { method: request.method(), headers }), { secret: SECRET, accountApi: { SHADE_API_URL: 'https://admin.example' }, fetcher: session as unknown as typeof fetch })
      return route.fulfill({ status: answer.status, headers: Object.fromEntries(answer.headers), body: await answer.text() })
    }
    return route.fulfill({ status: 404, body: 'Not found' })
  })
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
  return { messages, asked }
}

for (const framework of ['react', 'vue', 'svelte'] as const) {
  const name = { react: 'React (Next)', vue: 'Vue (Nuxt)', svelte: 'Svelte (SvelteKit)' }[framework]

  test.describe(`a static page's deferred server island with ${name} (decision 0017)`, () => {
    test.use({ storageState: { cookies: [], origins: [] } })

    test('is filled for the visitor who is signed in, from the site\'s own route, without a mismatch', async ({ page }) => {
      const { messages, asked } = await open(page, framework, { signedIn: true })
      await expect(page.getByText('Welcome back, Sam')).toBeVisible()
      await expect(page.getByText('For everyone')).toBeVisible()
      expect(asked).toEqual([ORIGIN])
      expect(await page.evaluate('window.hydrationErrors')).toEqual([])
      expect(messages.filter(message => /hydrat|mismatch/i.test(message))).toEqual([])
    })

    test('is filled for nobody without the sign-in cookie', async ({ page }) => {
      await open(page, framework, { signedIn: false })
      await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
      await expect(page.getByText('Welcome back')).toHaveCount(0)
    })

    test('stays empty when the route refuses a payload changed in the page', async ({ page }) => {
      const { asked } = await open(page, framework, { signedIn: true, tamper: true })
      await expect.poll(() => asked.length).toBe(1)
      await expect(page.locator('shade-island')).toBeEmpty()
      await expect(page.getByText('Welcome back')).toHaveCount(0)
    })

    test('under a base path, asks the island route there', async ({ page }) => {
      const { asked } = await open(page, framework, { signedIn: true, base: framework === 'vue' ? '/docs/' : '/docs' })
      await expect(page.getByText('Welcome back, Sam')).toBeVisible()
      expect(asked).toEqual([ORIGIN])
    })
  })
}
