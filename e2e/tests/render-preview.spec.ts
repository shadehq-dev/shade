import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '../test.ts'
import { clientBundle, serverHtml, type Framework } from '../render-bundles.ts'
import { resolvePage, scriptJson, type RenderResult } from '../../packages/render/src/index.ts'
import { bound, el, ex, lit, text, tree } from '../../packages/render/src/test-helpers.ts'
import { shadePreviewProxy } from '../../packages/next/src/preview.ts'
import { previewPageHeaders } from '../../packages/nuxt/src/preview-policy.ts'
import { shadePreviewHandle } from '../../packages/sveltekit/src/preview.ts'

/*
 * The preview route of Next, Nuxt and SvelteKit in a real browser (decision 0017): each framework renders the draft
 * and hydrates it, with the headers and Content-Security-Policy its adapter gives the preview (Next's proxy with its
 * nonce, the Nuxt module's policy from what Nuxt wrote, the SvelteKit handle with SvelteKit's own nonce). The page's
 * own scripts and styles run (the head's, the framework's), its island works, and a script or style in the page's
 * body that the page didn't write (markup that slipped through) never applies. Only the admin may frame it.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SITE = 'http://preview-site.test'
const ADMIN = 'http://preview-admin.test'
const OTHER = 'http://preview-other.test'
const ENV = { NODE_ENV: 'production', SHADE_API_URL: ADMIN, SHADE_ACCOUNT_URL: SITE }

function draft(): RenderResult {
  const island = {
    id: 'ci',
    type: 'island',
    render: 'client',
    state: { count: { type: 'number', initial: lit(0) } },
    children: [el('add', 'button', { type: 'button' }, [text('at', bound('\'Count: \' + formatNumber(state.count)'))], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'count', value: ex('state.count + 1') }] }] })]
  }
  const result = resolvePage({ tree: tree(el('h', 'h1', {}, [text('ht', 'Draft of the day')]), island as never), locale: 'en' })
  expect(result.issues).toEqual([])
  return result
}

/** Records the policy's refusals before anything else runs: the head's own script, so it must be allowed itself. */
const WATCH = 'window.refused = []; window.hydrationErrors = []; window.islandErrors = []; document.addEventListener(\'securitypolicyviolation\', event => window.refused.push(event.violatedDirective + \' \' + event.sample))'
const THEME = `${readFileSync(join(ROOT, 'packages/render/src/render.css'), 'utf8')}\n:root{--preview-theme:1}`
/** What slipped into the body as markup: a renderer bug's script and style. */
const SLIPPED = '<script>window.slipped = true</script><style>body{background:rgb(255, 0, 0)}</style>'
/** The framework's own inline script in the body (Next's flight data, Nuxt's config, SvelteKit's start). */
const OWN = 'window.frameworkRan = true'

/** The preview page and its headers, as each framework's adapter gives them. */
async function previewPage(framework: Framework): Promise<{ html: string, headers: Record<string, string> }> {
  const results = [{ nodes: draft().nodes }]
  const body = `<main id="app">${await serverHtml(framework, results)}</main>`
  const data = `<script type="application/json" id="results">${scriptJson(results)}</script>`
  const document = (head: string, rest: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Preview</title>${head}</head><body>${body}${SLIPPED}${rest}</body></html>`
  const keep = (from: Headers) => Object.fromEntries(['content-security-policy', 'cache-control', 'x-robots-tag', 'referrer-policy'].flatMap(name => (from.get(name) ? [[name, from.get(name)!]] : [])))
  if (framework === 'react') {
    // Next takes the nonce from the request's policy the proxy set, and puts it on its own scripts; the layout reads it
    // (`shadePreviewNonce`) for its own style and script.
    const answer = await shadePreviewProxy(new Request(`${SITE}/preview?token=t`), ENV)
    const nonce = answer.headers.get('x-middleware-request-x-nonce')!
    const head = `<script nonce="${nonce}">${WATCH}</script><style nonce="${nonce}">${THEME}</style>`
    return { html: document(head, `${data}<script nonce="${nonce}">${OWN}</script><script nonce="${nonce}" type="module" src="/client.js"></script>`), headers: keep(answer.headers) }
  }
  if (framework === 'vue') {
    // Nuxt hands its `render:html` hook the head, the rendered body and what it appends: only the first and last are its own.
    const head = `<script>${WATCH}</script><style>${THEME}</style>`
    const bodyAppend = `${data}<script>${OWN}</script><script type="module" src="/client.js"></script>`
    const headers = previewPageHeaders({ head: [head], body: [body], bodyAppend: [bodyAppend] }, ENV, false)
    return { html: document(head, bodyAppend), headers }
  }
  // SvelteKit, with `kit.csp` set, puts its nonce on its own script and in its own policy; the handle builds on both.
  const head = `<script>${WATCH}</script><style>${THEME}</style>`
  const kit = new Response(document(head, `${data}<script nonce="kit-nonce">${OWN}</script><script type="module" src="/client.js"></script>`), { headers: { 'content-type': 'text/html', 'content-security-policy': 'script-src \'self\' \'nonce-kit-nonce\'' } })
  const answer = await shadePreviewHandle(ENV)({ event: { route: { id: '/preview' } }, resolve: () => kit })
  return { html: await answer.text(), headers: keep(answer.headers) }
}

async function open(page: Page, framework: Framework): Promise<Record<string, string>> {
  const { html, headers } = await previewPage(framework)
  const client = await clientBundle(framework)
  await page.route(`${SITE}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/preview') return route.fulfill({ contentType: 'text/html', headers, body: html })
    if (path === '/client.js') return route.fulfill({ contentType: 'text/javascript', body: client })
    return route.fulfill({ status: 404, body: 'Not found' })
  })
  for (const origin of [ADMIN, OTHER]) {
    await page.route(`${origin}/**`, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Editor</title><iframe title="Preview" src="${SITE}/preview?token=t"></iframe>` }))
  }
  return headers
}

for (const framework of ['react', 'vue', 'svelte'] as const) {
  const name = { react: 'Next', vue: 'Nuxt', svelte: 'SvelteKit' }[framework]

  test.describe(`the preview route in ${name} (decision 0017)`, () => {
    test.use({ storageState: { cookies: [], origins: [] } })
    test.beforeAll(async () => {
      test.setTimeout(120_000)
      await Promise.all([serverHtml(framework, [{ nodes: draft().nodes }]), clientBundle(framework)])
    })

    test('runs the page\'s own scripts and styles and its island, and nothing that slipped into its body', async ({ page }) => {
      const headers = await open(page, framework)
      expect(headers).toMatchObject({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' })
      expect(headers['content-security-policy']).not.toContain('unsafe-inline')
      await page.goto(`${SITE}/preview?token=t`)
      await page.waitForFunction('window.ready === true')
      const add = page.getByRole('button', { name: /Count/ })
      await add.click()
      await expect(add).toHaveText('Count: 1')
      expect(await page.evaluate('window.frameworkRan')).toBe(true)
      expect(await page.evaluate('getComputedStyle(document.documentElement).getPropertyValue(\'--preview-theme\').trim()')).toBe('1')
      expect(await page.evaluate('window.slipped')).toBeUndefined()
      expect(await page.evaluate('getComputedStyle(document.body).backgroundColor')).not.toBe('rgb(255, 0, 0)')
      expect(await page.evaluate('window.hydrationErrors')).toEqual([])
      await expect.poll(() => page.evaluate('window.refused.length')).toBe(2)
      expect(await page.evaluate('window.refused.map(refusal => refusal.split(\' \')[0]).sort()')).toEqual(['script-src-elem', 'style-src-elem'])
    })

    test('may be framed by the admin only', async ({ page }) => {
      await open(page, framework)
      await page.goto(`${ADMIN}/`)
      await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Draft of the day' })).toBeVisible()
      await page.goto(`${OTHER}/`)
      const frame = page.frames().find(candidate => candidate !== page.mainFrame())!
      await expect.poll(() => frame.evaluate('document.querySelector(\'h1\')?.textContent ?? null').catch(() => null)).toBeNull()
      await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Draft of the day' })).toHaveCount(0)
    })
  })
}
