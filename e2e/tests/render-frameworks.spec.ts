import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '../test.ts'
import { clientBundle, serverHtml, type Framework } from '../render-bundles.ts'
import { initialView, resolvePage, scriptJson, toHtml, type RenderResult, type ResolvedNode } from '../../packages/render/src/index.ts'
import { bound, el, ex, lit, text, tree } from '../../packages/render/src/test-helpers.ts'

/*
 * The four renderers' client islands in a real browser (decision 0017): each framework renders the page on its
 * server and hydrates it in the browser as it would on a site (React for Next, Vue for Nuxt, Svelte for SvelteKit,
 * and the DOM runtime Astro's islands use), then the same clicks and typing go through each one. They must hydrate
 * without a mismatch, run the islands' actions the same way, keep what the island's state doesn't hold (a disclosure
 * the visitor opened, what was typed in a field the state doesn't hold), keep a controlled checkbox and select in
 * line with the state, and, given another page with the same island (the next page of a route), run the new
 * island's actions.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ORIGIN = 'http://render-frameworks.test'

/** A client island as a page holds it; `start` and `step` make the next page's island differ from the first's. */
function islandPage(start: number, step: number): RenderResult {
  const island = {
    id: 'ci',
    type: 'island',
    render: 'client',
    state: {
      count: { type: 'number', initial: lit(start) },
      on: { type: 'boolean', initial: lit(false) },
      size: { type: 'text', initial: lit('s') },
      query: { type: 'text', initial: lit('') }
    },
    children: [
      el('add', 'button', { type: 'button' }, [text('at', bound('\'Count: \' + formatNumber(state.count)'))], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'count', value: ex(`state.count + ${step}`) }] }] }),
      el('more', 'details', {}, [el('ms', 'summary', {}, [text('mst', 'More')]), el('mp', 'p', {}, [text('mpt', 'Opening hours')])]),
      el('nl', 'label', { for: 'note' }, [text('nlt', 'Note')]),
      el('note', 'input', { id: 'note', type: 'text', value: 'Ask for Ada' }),
      el('ol', 'label', { for: 'on' }, [text('olt', 'Notify')]),
      el('on', 'input', { id: 'on', type: 'checkbox', checked: bound('state.on') }, undefined, { events: [{ on: 'change', actions: [{ action: 'toggleState', state: 'on' }] }] }),
      { id: 'if', type: 'if', condition: bound('state.on'), then: [el('yes', 'p', {}, [text('yt', 'Notifications on')])], else: [el('no', 'p', {}, [text('nt', 'Notifications off')])] },
      el('sl', 'label', { for: 'size' }, [text('slt', 'Size')]),
      el('size', 'select', { id: 'size' }, [
        el('s', 'option', { value: 's', selected: bound('state.size == \'s\'') }, [text('st', 'Small')]),
        el('l', 'option', { value: 'l', selected: bound('state.size == \'l\'') }, [text('lt', 'Large')])
      ], { events: [{ on: 'change', actions: [{ action: 'setState', state: 'size', value: ex('event.value') }] }] }),
      el('sizes', 'p', {}, [text('szt', bound('\'Size: \' + state.size'))]),
      el('small', 'button', { type: 'button' }, [text('smt', 'Back to small')], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'size', value: ex('\'s\'') }] }] }),
      el('wl', 'label', { for: 'where' }, [text('wlt', 'Where')]),
      el('where', 'input', { id: 'where', type: 'text', value: bound('state.query') }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
      el('echo', 'p', {}, [text('et', bound('\'Going to \' + state.query'))])
    ]
  }
  const result = resolvePage({ tree: tree(island as never), locale: 'en' })
  expect(result.issues).toEqual([])
  return result
}

const PAGES = [islandPage(0, 1), islandPage(100, 10)]

/** The page as Astro writes it: the island's first view, its data after it. */
function domHtml(nodes: readonly ResolvedNode[]): string {
  return nodes.map(node => node.kind === 'client-island'
    ? `${toHtml([node], { islandView: island => initialView(island.island) })}<script type="application/json" data-shade-island-data>${scriptJson(node.island)}</script>`
    : toHtml([node])).join('')
}

async function open(page: Page, framework: Framework | 'dom'): Promise<string[]> {
  const results = PAGES.map(result => ({ nodes: result.nodes }))
  const body = framework === 'dom' ? domHtml(PAGES[0]!.nodes) : await serverHtml(framework, results)
  const client = await clientBundle(framework)
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Render frameworks</title>
    <style>${readFileSync(join(ROOT, 'packages/render/src/render.css'), 'utf8')}</style></head>
    <body><script>window.hydrationErrors = []; window.islandErrors = []</script><main id="app">${body}</main>
    <script type="application/json" id="results">${scriptJson(results)}</script>
    <script type="module" src="/client.js"></script></body></html>`
  const messages: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') messages.push(message.text())
  })
  page.on('pageerror', error => messages.push(error.message))
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (path === '/client.js') return route.fulfill({ contentType: 'text/javascript', body: client })
    return route.fulfill({ status: 404, body: 'Not found' })
  })
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
  return messages
}

for (const framework of ['react', 'vue', 'svelte', 'dom'] as const) {
  const name = { react: 'React (Next)', vue: 'Vue (Nuxt)', svelte: 'Svelte (SvelteKit)', dom: 'the DOM runtime (Astro)' }[framework]

  test.describe(`a client island hydrated by ${name} (decision 0017)`, () => {
    // Bundling the framework's pages (esbuild, and Svelte's compiler) takes seconds, and up to half a minute beside
    // other suites: done once before the tests, under a time of its own, rather than in the first test's 30 seconds.
    test.beforeAll(async () => {
      test.setTimeout(120_000)
      await (framework === 'dom' ? clientBundle('dom') : Promise.all([serverHtml(framework, PAGES.map(result => ({ nodes: result.nodes }))), clientBundle(framework)]))
    })

    test('hydrates without a mismatch and runs the island\'s actions', async ({ page }) => {
      const messages = await open(page, framework)
      const add = page.getByRole('button', { name: /Count/ })
      await expect(add).toHaveText('Count: 0')
      await add.click()
      await add.click()
      await expect(add).toHaveText('Count: 2')
      const where = page.getByLabel('Where')
      await where.click()
      await page.keyboard.type('/sky')
      await expect(where).toBeFocused()
      await expect(where).toHaveValue('/sky')
      await expect(page.getByText('Going to /sky')).toBeVisible()
      expect(await page.evaluate('window.hydrationErrors')).toEqual([])
      expect(messages.filter(message => /hydrat|mismatch/i.test(message))).toEqual([])
      expect(await page.evaluate('window.islandErrors')).toEqual([])
    })

    test('keeps what the island\'s state doesn\'t hold: an open disclosure, a field\'s text', async ({ page }) => {
      await open(page, framework)
      await page.getByText('More').click()
      await expect(page.getByText('Opening hours')).toBeVisible()
      await page.getByLabel('Note').fill('call first')
      await page.getByRole('button', { name: /Count/ }).click()
      await expect(page.getByRole('button', { name: /Count/ })).toHaveText('Count: 1')
      await expect(page.locator('details')).toHaveAttribute('open', '')
      await expect(page.getByText('Opening hours')).toBeVisible()
      await expect(page.getByLabel('Note')).toHaveValue('call first')
    })

    test('keeps a checkbox and a select in line with the island\'s state', async ({ page }) => {
      await open(page, framework)
      const notify = page.getByLabel('Notify')
      await notify.click()
      await expect(notify).toBeChecked()
      await expect(page.getByText('Notifications on')).toBeVisible()
      await notify.click()
      await expect(notify).not.toBeChecked()
      await expect(page.getByText('Notifications off')).toBeVisible()
      const size = page.getByLabel('Size')
      await size.selectOption('l')
      await expect(page.getByText('Size: l')).toBeVisible()
      await expect(size).toHaveValue('l')
      await page.getByRole('button', { name: 'Back to small' }).click()
      await expect(page.getByText('Size: s')).toBeVisible()
      await expect(size).toHaveValue('s')
    })

    if (framework !== 'dom') {
      test('runs the new island\'s actions when it is given another page with the same island', async ({ page }) => {
        await open(page, framework)
        const add = page.getByRole('button', { name: /Count/ })
        await add.click()
        await expect(add).toHaveText('Count: 1')
        await page.evaluate('window.renderPage(1)')
        await expect(add).toHaveText('Count: 100')
        await add.click()
        await expect(add).toHaveText('Count: 110')
        await add.click()
        await expect(add).toHaveText('Count: 120')
      })
    }
  })
}
