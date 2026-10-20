import { existsSync, readFileSync, statSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '../test'
import { expectAccessible } from '../a11y'
import { initialView, resolvePage, scriptJson, toHtml, type RenderInput, type ResolvedNode } from '../../packages/render/src/index'
import { FIXTURES } from '../../packages/render/src/conformance/index'
import { bound, el, ex, lit, text, tree } from '../../packages/render/src/test-helpers'

/*
 * The rendering core's browser side in a real browser (decision 0063): SHADE's widgets' keyboard behaviour and focus
 * (`defineWidgets`), and a client island patched in place by `@shadestack/render/dom` (Astro's renderer), its actions
 * run by the same islands' runtime the other frameworks use. No server: the page and the package's own TypeScript
 * modules are served from the repository by the test, types stripped, so the browser runs exactly this source.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ZOD = dirname(createRequire(join(ROOT, 'packages/tree/package.json')).resolve('zod'))
const ORIGIN = 'http://render.test'

const IMPORTS = {
  '@shadestack/render/dom': '/m/packages/render/src/dom/index.ts',
  '@shadestack/render/island': '/m/packages/render/src/island-entry.ts',
  '@shadestack/render': '/m/packages/render/src/index.ts',
  '@shadestack/tree/html': '/m/packages/tree/src/html.ts',
  '@shadestack/tree': '/m/packages/tree/src/index.ts',
  '@shadestack/expressions/evaluation': '/m/packages/expressions/src/evaluation.ts',
  '@shadestack/expressions': '/m/packages/expressions/src/index.ts',
  '@shadestack/styles': '/m/packages/styles/src/index.ts',
  'zod': '/z/index.js'
}

/** A file under `base` for a module path, the way a bundler finds it: as written, with `.ts`, or its `index.ts`. */
function moduleFile(base: string, path: string): string | null {
  const file = resolve(base, path)
  if (!file.startsWith(base)) return null
  for (const candidate of [file, `${file}.ts`, join(file, 'index.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

/** The page's nodes as HTML, each client island followed by its data, as Astro's renderer writes them. */
function pageWithIslands(nodes: readonly ResolvedNode[]): string {
  return nodes.map(node => node.kind === 'client-island'
    ? `${toHtml([node], { islandView: island => initialView(island.island) })}<script type="application/json" data-shade-island-data>${scriptJson(node.island)}</script>`
    : toHtml([node])).join('')
}

async function open(page: Page, input: RenderInput): Promise<void> {
  const result = resolvePage(input)
  expect(result.issues).toEqual([])
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Render test</title>
    <style>${readFileSync(join(ROOT, 'packages/render/src/render.css'), 'utf8')}</style>
    <script type="importmap">${JSON.stringify({ imports: IMPORTS })}</script></head>
    <body><main>${pageWithIslands(result.nodes)}</main>
    <script type="module">
      import { defineIslands, defineWidgets } from '@shadestack/render/dom'
      window.navigated = []
      window.islandErrors = []
      defineWidgets()
      defineIslands({ navigate: url => window.navigated.push(url), onError: error => window.islandErrors.push(error) })
      window.ready = true
    </script></body></html>`
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname)
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    const [base, rest] = path.startsWith('/m/') ? [ROOT, path.slice(3)] : path.startsWith('/z/') ? [ZOD, path.slice(3)] : [null, '']
    const file = base ? moduleFile(base, rest) : null
    if (!file || (base === ROOT && !file.startsWith(join(ROOT, 'packages')))) return route.fulfill({ status: 404, body: 'Not found' })
    const source = readFileSync(file, 'utf8')
    return route.fulfill({ contentType: 'text/javascript', body: file.endsWith('.ts') ? stripTypeScriptTypes(source, { mode: 'transform' }) : source })
  })
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
}

const widgets = FIXTURES.find(fixture => fixture.name === 'widgets')!.input

test.describe('SHADE\'s widgets in the browser (decision 0063)', () => {
  test('tabs move with the arrow keys, Home and End, showing their panel', async ({ page }) => {
    await open(page, widgets)
    const summer = page.getByRole('tab', { name: 'Summer' })
    const winter = page.getByRole('tab', { name: 'Winter' })
    await expect(page.getByRole('tabpanel', { name: 'Summer' })).toBeVisible()
    await expect(page.getByText('Snow')).toBeHidden()
    await summer.focus()
    await page.keyboard.press('ArrowRight')
    await expect(winter).toBeFocused()
    await expect(winter).toHaveAttribute('aria-selected', 'true')
    await expect(summer).toHaveAttribute('tabindex', '-1')
    await expect(page.getByRole('tabpanel', { name: 'Winter' })).toBeVisible()
    await expect(page.getByText('Sun')).toBeHidden()
    await page.keyboard.press('ArrowRight')
    await expect(summer).toBeFocused()
    await page.keyboard.press('End')
    await expect(winter).toBeFocused()
    await page.keyboard.press('Home')
    await expect(summer).toBeFocused()
    await winter.click()
    await expect(page.getByText('Snow')).toBeVisible()
  })

  test('a dialog opens modal, keeps focus inside, closes on Escape and gives focus back', async ({ page }) => {
    await open(page, widgets)
    const opener = page.getByRole('button', { name: 'Terms' })
    await opener.click()
    const dialog = page.getByRole('dialog', { name: 'Our terms' })
    await expect(dialog).toBeVisible()
    await expect(page.locator('dialog .shade-dialog__close')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
    await opener.click()
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
    await expect(opener).toBeFocused()
  })

  test('a menu opens from its button with the keyboard, moves with the arrows and closes on Escape', async ({ page }) => {
    await open(page, widgets)
    const button = page.getByRole('button', { name: 'Account' })
    await expect(page.getByRole('menu')).toBeHidden()
    await button.focus()
    await page.keyboard.press('ArrowDown')
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('menuitem', { name: 'Orders' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: 'Help' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: 'Orders' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    await expect(button).toBeFocused()
    await expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  test('an exclusive accordion keeps one disclosure open', async ({ page }) => {
    await open(page, widgets)
    await expect(page.getByText('9 to 5')).toBeVisible()
    await page.getByText('Prices').click()
    await expect(page.getByText('Ask us')).toBeVisible()
    await expect(page.getByText('9 to 5')).toBeHidden()
  })

  test('the widgets pass axe (WCAG 2.1 AA)', async ({ page }) => {
    await open(page, widgets)
    await expectAccessible(page)
    await page.getByRole('button', { name: 'Account' }).click()
    await page.getByRole('button', { name: 'Terms' }).click()
    await expectAccessible(page)
  })
})

test.describe('a client island in the browser (decision 0063)', () => {
  const island = (): RenderInput => ({
    locale: 'en',
    tree: tree({
      id: 'ci',
      type: 'island',
      render: 'client',
      state: { count: { type: 'number', initial: lit(0) }, query: { type: 'text', initial: lit('') } },
      children: [
        el('add', 'button', { type: 'button' }, [text('at', bound('\'Count: \' + formatNumber(state.count)'))], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'count', value: ex('state.count + 1') }] }] }),
        el('label', 'label', { for: 'q' }, [text('lt', 'Where to')]),
        el('q', 'input', { id: 'q', type: 'text', value: bound('state.query') }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
        el('echo', 'p', {}, [text('et', bound('\'Going to \' + state.query'))]),
        el('go', 'button', { type: 'button' }, [text('gt', 'Go')], { events: [{ on: 'click', actions: [{ action: 'navigate', to: bound('state.query') }] }] })
      ]
    } as never)
  })

  test('changes its state on events and patches the page in place, keeping the field\'s focus', async ({ page }) => {
    await open(page, island())
    const add = page.getByRole('button', { name: /Count/ })
    await expect(add).toHaveText('Count: 0')
    await add.click()
    await add.click()
    await expect(add).toHaveText('Count: 2')
    const field = page.getByLabel('Where to')
    await field.click()
    await page.keyboard.type('/sky')
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('/sky')
    await expect(page.getByText('Going to /sky')).toBeVisible()
  })

  test('navigates only to URLs on the links\' allow-list, whatever was typed', async ({ page }) => {
    await open(page, island())
    const field = page.getByLabel('Where to')
    for (const url of ['javascript:alert(document.domain)', 'data:text/html,<script>alert(1)</script>', '//evil.example']) {
      await field.fill(url)
      await page.getByRole('button', { name: 'Go' }).click()
    }
    await field.fill('/sky')
    await page.getByRole('button', { name: 'Go' }).click()
    expect(await page.evaluate('window.navigated')).toEqual(['/sky'])
    expect(await page.evaluate('window.islandErrors.map(error => error.code)')).toEqual(['url', 'url', 'url'])
  })
})
