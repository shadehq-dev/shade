import { existsSync, readFileSync, statSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, type Page } from '../test.ts'
import { expectAccessible } from '../a11y.ts'
import { initialView, resolvePage, scriptJson, toHtml, type RenderInput, type ResolvedNode } from '../../packages/render/src/index.ts'
import { compileStyles, emptyStyleSheet, hex, keyword, px, type StyleSheet } from '../../packages/styles/src/index.ts'
import { FIXTURES } from '../../packages/render/src/conformance/index.ts'
import { bound, el, ex, lit, text, tree } from '../../packages/render/src/test-helpers.ts'
import type { TreeNode } from '../../packages/tree/src/index.ts'

/*
 * The rendering core's browser side in a real browser (decision 0017): SHADE's widgets' keyboard behaviour and focus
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
  '@shadestack/tree/dom-names': '/m/packages/tree/src/dom-names.ts',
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

/** `styles` compiled as a publish compiles them, or a failed test. */
function compiled(styles: StyleSheet): string {
  const result = compileStyles(styles)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.css
}

/** The page's script: SHADE's widgets and the islands' runtime. */
const MODULE_SCRIPT = `<script type="module">
      import { defineIslands, defineWidgets } from '@shadestack/render/dom'
      window.navigated = []
      window.islandErrors = []
      defineWidgets()
      defineIslands({ navigate: url => window.navigated.push(url), onError: error => window.islandErrors.push(error) })
      window.ready = true
    </script>`

/** Opens `input` rendered as a page; `scripts: false` leaves out the widgets' and islands' script (blocked or failed). */
async function open(page: Page, input: RenderInput, css = '', { scripts = true } = {}): Promise<void> {
  const result = resolvePage(input)
  expect(result.issues).toEqual([])
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Render test</title>
    <style>${readFileSync(join(ROOT, 'packages/render/src/render.css'), 'utf8')}</style>
    <style>${css}</style>
    <script type="importmap">${JSON.stringify({ imports: IMPORTS })}</script></head>
    <body><main>${pageWithIslands(result.nodes)}</main>
    ${scripts ? MODULE_SCRIPT : '<script>window.ready = true</script>'}</body></html>`
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname)
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    const [base, rest] = path.startsWith('/m/') ? [ROOT, path.slice(3)] : path.startsWith('/z/') ? [ZOD, path.slice(3)] : [null, '']
    const file = base ? moduleFile(base, rest) : null
    if (!file || (base === ROOT && !file.startsWith(join(ROOT, 'packages')))) return route.fulfill({ status: 404, body: 'Not found' })
    const source = readFileSync(file, 'utf8')
    return route.fulfill({ contentType: 'text/javascript', body: file.endsWith('.ts') ? stripTypeScriptTypes(source) : source })
  })
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
}

const widgets = FIXTURES.find(fixture => fixture.name === 'widgets')!.input

test.describe('SHADE\'s widgets in the browser (decision 0017)', () => {
  test('without the widget script every tab panel and menu link can be reached', async ({ page }) => {
    await open(page, widgets, '', { scripts: false })
    await expect(page.getByRole('tabpanel', { name: 'Summer' })).toBeVisible()
    await expect(page.getByRole('tabpanel', { name: 'Winter' })).toBeVisible()
    // Buttons that need the script don't show; the menu's links are a plain list.
    await expect(page.getByRole('tablist')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Account' })).toBeHidden()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Orders' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Help' })).toBeVisible()
    await expectAccessible(page)
  })

  test('tabs move with the arrow keys, Home and End, showing their panel', async ({ page }) => {
    await open(page, widgets)
    const summer = page.getByRole('tab', { name: 'Summer' })
    const winter = page.getByRole('tab', { name: 'Winter' })
    await expect(page.getByRole('tablist', { name: 'Seasons' })).toBeVisible()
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

  test('in a right-to-left page ArrowLeft moves to the next tab and ArrowRight to the previous one', async ({ page }) => {
    type Node = TreeNode
    const tab = (id: string, label: string): Node => ({ id, type: 'component', component: 'shade:tab', props: { label: lit({ en: label }) }, slots: { content: [text(`${id}-text`, label)] } }) as Node
    const tabs = { id: 'tabs', type: 'component', component: 'shade:tabs', props: { label: lit({ en: 'Seasons' }) }, slots: { tabs: [tab('t1', 'Spring'), tab('t2', 'Summer'), tab('t3', 'Autumn')] } } as Node
    await open(page, { ...widgets, tree: tree(tabs) }, 'main { direction: rtl; }')
    const spring = page.getByRole('tab', { name: 'Spring' })
    const summer = page.getByRole('tab', { name: 'Summer' })
    await spring.focus()
    await page.keyboard.press('ArrowLeft')
    await expect(summer).toBeFocused()
    await expect(page.getByRole('tabpanel', { name: 'Summer' })).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(spring).toBeFocused()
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
    await page.getByRole('button', { name: 'Schließen' }).click()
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

test.describe('a client island in the browser (decision 0017)', () => {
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

  // An icon was refused in interactive parts until UI review 6b (shade#36), so a branch that turned true showed nothing.
  test('draws an icon in a Show-if branch that turns true in the browser', async ({ page }) => {
    await open(page, {
      locale: 'en',
      tree: tree({
        id: 'ci',
        type: 'island',
        render: 'client',
        state: { open: { type: 'boolean', initial: lit(false) } },
        children: [
          el('toggle', 'button', { type: 'button' }, [text('tt', 'Show')], { events: [{ on: 'click', actions: [{ action: 'setState', state: 'open', value: ex('!state.open') }] }] }),
          { id: 'if', type: 'if', condition: bound('state.open'), then: [
            el('p', 'p', {}, [{ id: 'i', type: 'component', component: 'shade:icon', props: { name: lit('mail'), label: lit({ en: 'Mail' }) }, slots: {} } as never, text('pt', ' Write to us')])
          ], else: [] }
        ]
      } as never)
    })
    await expect(page.getByRole('img', { name: 'Mail' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Show' }).click()
    const icon = page.locator('shade-icon svg')
    await expect(page.getByRole('img', { name: 'Mail' })).toBeVisible()
    expect(await icon.evaluate(svg => svg.namespaceURI)).toBe('http://www.w3.org/2000/svg')
    expect(await icon.evaluate(svg => svg.querySelectorAll('path, circle, rect').length)).toBeGreaterThan(0)
    const box = await icon.boundingBox()
    expect(box?.width).toBeGreaterThan(0)
    expect(await page.evaluate('window.islandErrors')).toEqual([])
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

test.describe('the compiled styles in the browser (decision 0015)', () => {
  // Every value the browser can't parse is dropped without a word, so each is read back as the browser computed it.
  const styles: StyleSheet = {
    ...emptyStyleSheet(),
    classes: [
      { id: 'frame', name: 'Frame', rules: [{ declarations: { width: px(496) } }] },
      { id: 'dots', name: 'Dots', rules: [{ declarations: {
        'background-image': { kind: 'radial-gradient', shape: 'circle', stops: [{ color: hex('#e5e5e5'), at: px(1) }, { color: hex('#0000'), at: px(1) }] },
        'background-size': px(32),
        'width': { kind: 'calc', left: { kind: 'length', value: 100, unit: '%' }, operator: '-', right: px(96) }
      } }] },
      { id: 'stripes', name: 'Stripes', rules: [{ declarations: {
        'background-image': { kind: 'gradient', angle: 45, repeating: true, stops: [{ color: hex('#000'), at: px(0) }, { color: hex('#fff'), at: px(8) }] }
      } }] },
      { id: 'rings', name: 'Rings', rules: [{ declarations: {
        'background-image': { kind: 'radial-gradient', repeating: true, size: 'closest-side', position: { x: 25, y: 75 }, stops: [{ color: hex('#000') }, { color: hex('#fff'), at: 20 }] }
      } }] },
      { id: 'choice', name: 'Choice', rules: [
        { declarations: { 'background-color': hex('#ffffff'), 'accent-color': hex('#171717') } },
        { state: 'checked', declarations: { 'background-color': hex('#171717') } }
      ] },
      { id: 'mark', name: 'Mark', rules: [{ state: 'checked', declarations: { opacity: { kind: 'number', value: 0.5 } } }] },
      { id: 'note', name: 'Note', rules: [{ declarations: { resize: keyword('vertical') } }] }
    ]
  }
  const input = (): RenderInput => ({
    locale: 'en',
    tree: tree(
      el('frame', 'div', {}, [el('dots', 'div', {}, [text('dt', 'Dots')], { classes: ['dots'] })], { classes: ['frame'] }),
      el('stripes', 'div', {}, [text('st', 'Stripes')], { classes: ['stripes'] }),
      el('rings', 'div', {}, [text('rt', 'Rings')], { classes: ['rings'] }),
      el('business', 'label', {}, [el('rb', 'input', { type: 'radio', name: 'asking', value: 'business' }, undefined, { classes: ['mark'] }), text('bt', 'A business')], { classes: ['choice'] }),
      el('developer', 'label', {}, [el('rd', 'input', { type: 'radio', name: 'asking', value: 'developer' }, undefined, { classes: ['mark'] }), text('dvt', 'A developer')], { classes: ['choice'] }),
      el('nl', 'label', { for: 'message' }, [text('nlt', 'Message')]),
      el('message', 'textarea', { id: 'message', name: 'message' }, undefined, { classes: ['note'] })
    )
  })
  const computed = (page: Page, selector: string, property: string) => page.locator(selector).evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

  test('draws radial and repeating gradients and calc() lengths', async ({ page }) => {
    await open(page, input(), compiled(styles))
    expect(await computed(page, '.dots', 'background-image')).toBe('radial-gradient(circle, rgb(229, 229, 229) 1px, rgba(0, 0, 0, 0) 1px)')
    expect(await computed(page, '.dots', 'width')).toBe('400px')
    expect(await computed(page, '.stripes', 'background-image')).toBe('repeating-linear-gradient(45deg, rgb(0, 0, 0) 0px, rgb(255, 255, 255) 8px)')
    expect(await computed(page, '.rings', 'background-image')).toBe('repeating-radial-gradient(closest-side at 25% 75%, rgb(0, 0, 0), rgb(255, 255, 255) 20%)')
  })

  test('styles a checked choice and the label around it, and takes accent-color and resize', async ({ page }) => {
    await open(page, input(), compiled(styles))
    expect(await computed(page, 'label.choice >> nth=0', 'background-color')).toBe('rgb(255, 255, 255)')
    await page.getByLabel('A business').check()
    expect(await computed(page, 'label.choice >> nth=0', 'background-color')).toBe('rgb(23, 23, 23)')
    // The checked input itself, and not the other.
    expect(await computed(page, 'input[value=business]', 'opacity')).toBe('0.5')
    expect(await computed(page, 'input[value=developer]', 'opacity')).toBe('1')
    expect(await computed(page, 'label.choice >> nth=1', 'background-color')).toBe('rgb(255, 255, 255)')
    expect(await computed(page, 'label.choice >> nth=0', 'accent-color')).toBe('rgb(23, 23, 23)')
    expect(await computed(page, 'textarea', 'resize')).toBe('vertical')
  })
})
