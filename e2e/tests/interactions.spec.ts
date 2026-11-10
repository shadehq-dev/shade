import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, test, type Page } from '../test.ts'

/*
 * The interactions runtime (decision 0015, `@shadestack/interactions/runtime`) in a real browser: the Web Animations
 * API, the keyboard, hover and focus, an intersection observer and `prefers-reduced-motion`. The unit tests run it
 * on a fake DOM; this runs the same files, transpiled as they are (the runtime imports only the page format, which
 * imports nothing), on a page served from a made-up
 * origin, so it needs nothing of SHADE's server. The page's JSON is written by the package's own
 * `serializePageInteractions`, so the real serialiser meets a real parser and the real runtime.
 */

const ORIGIN = 'https://interactions.test'
const transpile = (file: string) => ts.transpileModule(readFileSync(new URL(`../../packages/interactions/src/${file}`, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText
const runtime = transpile('runtime.ts')
const pageFormat = transpile('page-format.ts')
// Imported by a computed path: the package's types need the DOM, which this project's TypeScript leaves out.
const pageModule = new URL('../../packages/interactions/src/page.ts', import.meta.url).href
const { serializePageInteractions } = await import(pageModule) as { serializePageInteractions: (page: unknown) => string }

const step = (targets: string[], keyframes: object[], duration = 200) => ({ targets, at: 0, duration, delay: 0, easing: 'ease-out', iterations: 1, direction: 'normal', keyframes })
const interactions = {
  version: 1,
  interactions: [
    { tree: 'page-1', id: 'intro', trigger: { on: 'load' }, targets: ['title'], steps: [step(['title'], [{ opacity: 0, translate: [0, 'px', 24, 'px'] }, { opacity: 1, translate: [0, 'px', 0, 'px'] }], 300)], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step(['panel'], [{ opacity: 0.2, scale: 0.9 }, { opacity: 1, scale: 1 }])], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'boxClick', trigger: { on: 'click', node: 'box', toggle: false }, targets: ['panel'], steps: [step(['panel'], [{ opacity: 0 }])], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['card'], steps: [step(['card'], [{ translate: [0, 'px', 0, 'px'] }, { translate: [0, 'px', -4, 'px'] }], 150)], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'reveal', trigger: { on: 'inView', node: 'later', threshold: 0.5, once: true }, targets: ['later'], steps: [step(['later'], [{ opacity: 0 }, { opacity: 1 }])], reducedMotion: 'skip' },
    { tree: 'page-1', id: 'tall', trigger: { on: 'inView', node: 'tall', threshold: 1, once: true }, targets: ['tall'], steps: [step(['tall'], [{ opacity: 0 }, { opacity: 1 }])], reducedMotion: 'opacity' }
  ]
}
// What validation never lets through, written by the same serialiser: text that would close its script element. The
// runtime would refuse it (an unknown key), so it stands in a script of its own that only the test reads.
const closingLabel = `</script><script>window.injected = true</script>&${String.fromCharCode(0x2028)}`
const crafted = { ...interactions, interactions: [...interactions.interactions, { ...interactions.interactions[0]!, id: 'closing', label: closingLabel }] }

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Interactions</title>
<style>body { margin: 0; font: 16px sans-serif } .spacer { height: 2400px }</style></head>
<body>
<h1 id="title" data-shade-interaction="page-1:title">Welcome</h1>
<button type="button" id="menu" data-shade-interaction="page-1:menuButton">Menu</button>
<div id="panel" data-shade-interaction="page-1:panel">Panel</div>
<div id="box" data-shade-interaction="page-1:box">Not a button</div>
<article id="card" data-shade-interaction="page-1:card"><a id="cardLink" href="#read">Read more</a></article>
<div class="spacer"></div>
<section id="later" data-shade-interaction="page-1:later">Later</section>
<section id="tall" style="height: 3000px" data-shade-interaction="page-1:tall">Taller than the screen</section>
<script type="application/json" id="crafted">${serializePageInteractions(crafted)}</script>
<script type="application/json" id="shade-interactions">${serializePageInteractions(interactions)}</script>
<script>window.reported = []; addEventListener('error', event => reported.push(event.error && event.error.code))</script>
<script type="module">
import { startInteractions, startPageInteractions } from '/runtime.js'
window.runtime = startPageInteractions()
window.startInteractions = startInteractions
const parts = keyframe => Object.keys(keyframe).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)).sort()
window.probe = {
  animations: id => document.getElementById(id).getAnimations().map(animation => ({ state: animation.playState, rate: animation.playbackRate, duration: animation.effect.getTiming().duration, parts: animation.effect.getKeyframes().map(parts) })),
  opacity: id => getComputedStyle(document.getElementById(id)).opacity,
  total: () => document.getAnimations().length
}
window.ready = true
</script>
</body></html>`

interface Probe { state: string, rate: number, duration: number, parts: string[][] }

/** Reads the page through its probe; strings, so this file needs no DOM types. */
const animations = (page: Page, id: string) => page.evaluate<Probe[]>(`probe.animations(${JSON.stringify(id)})`)
const opacity = (page: Page, id: string) => page.evaluate<string>(`probe.opacity(${JSON.stringify(id)})`)

async function open(page: Page) {
  await page.route(`${ORIGIN}/**`, (route) => {
    const url = route.request().url()
    if (url.endsWith('/runtime.js')) return route.fulfill({ contentType: 'text/javascript', body: runtime })
    if (url.endsWith('/page-format.ts')) return route.fulfill({ contentType: 'text/javascript', body: pageFormat })
    return route.fulfill({ contentType: 'text/html', body: html })
  })
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
}

test.describe('the interactions runtime in a browser (decision 0015)', () => {
  test('plays on load from typed keyframes, to the end', async ({ page }) => {
    await open(page)
    const [intro] = await animations(page, 'title')
    expect(intro!.parts).toEqual([['opacity', 'translate'], ['opacity', 'translate']])
    await expect.poll(() => opacity(page, 'title')).toBe('1')
    expect(await page.evaluate<string[]>('reported')).toEqual(['not-interactive'])
  })

  test('plays a click from the keyboard on a button, and never makes a div clickable', async ({ page }) => {
    await open(page)
    await page.locator('#menu').focus()
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await animations(page, 'panel')).map(item => item.rate)).toEqual([1])
    await page.keyboard.press('Space')
    await expect.poll(async () => (await animations(page, 'panel')).map(item => item.rate)).toEqual([-1])
    // The div got no tabindex or role, Tab passes it by, and clicking it plays nothing.
    await expect(page.locator('#box')).not.toHaveAttribute('tabindex')
    await expect(page.locator('#box')).not.toHaveAttribute('role')
    await page.keyboard.press('Tab')
    await expect(page.locator('#cardLink')).toBeFocused()
    await page.locator('#box').click()
    expect((await animations(page, 'panel')).map(item => item.rate)).toEqual([-1])
  })

  test('plays hover on the pointer and on focus, and back on leaving', async ({ page }) => {
    await open(page)
    await page.locator('#card').hover()
    await expect.poll(async () => (await animations(page, 'card')).map(item => item.rate)).toEqual([1])
    await page.mouse.move(600, 5)
    await expect.poll(async () => (await animations(page, 'card')).map(item => item.rate)).toEqual([-1])
    await page.locator('#cardLink').focus()
    await expect.poll(async () => (await animations(page, 'card')).map(item => item.rate)).toEqual([1])
  })

  test('shows the first keyframe until in view, then plays', async ({ page }) => {
    await open(page)
    await expect.poll(() => opacity(page, 'later')).toBe('0')
    await page.locator('#later').scrollIntoViewIfNeeded()
    await expect.poll(() => opacity(page, 'later')).toBe('1')
  })

  test('drops movement under reduced motion, keeps opacity and goes straight to the end, and skips what says skip', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page)
    const [intro] = await animations(page, 'title')
    expect(intro!.parts).toEqual([['opacity'], ['opacity']])
    // Nothing fades over time either: the end state at once.
    expect(intro!.duration).toBe(0)
    expect(await opacity(page, 'title')).toBe('1')
    await page.locator('#menu').click()
    await expect.poll(async () => (await animations(page, 'panel'))[0]?.parts).toEqual([['opacity'], ['opacity']])
    expect((await animations(page, 'panel'))[0]!.duration).toBe(0)
    // Skipped: nothing hides it, nothing plays.
    expect(await opacity(page, 'later')).toBe('1')
    expect(await animations(page, 'later')).toEqual([])
  })

  test('writes JSON nothing in it can close, which parses back to what was written', async ({ page }) => {
    await open(page)
    expect(await page.evaluate<boolean>('window.injected === true')).toBe(false)
    const read = await page.evaluate<{ interactions: { label?: string }[] }>(`JSON.parse(document.getElementById('crafted').textContent)`)
    expect(read.interactions.at(-1)!.label).toBe(closingLabel)
    expect(read.interactions).toHaveLength(crafted.interactions.length)
  })

  test('shows a section taller than the screen whose threshold is 1', async ({ page }) => {
    await open(page)
    await expect.poll(() => opacity(page, 'tall')).toBe('0')
    await page.evaluate(`document.getElementById('tall').scrollIntoView()`)
    await expect.poll(() => opacity(page, 'tall')).toBe('1')
  })

  test('reads reduced motion again when the visitor changes it, also for an animation built before', async ({ page }) => {
    await open(page)
    await page.locator('#card').hover()
    await expect.poll(async () => (await animations(page, 'card')).map(item => item.parts)).toEqual([[['translate'], ['translate']]])
    await page.mouse.move(600, 5)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('#card').hover()
    // The lift only moves, so under reduced motion nothing of it is left: its old animation is gone too.
    await expect.poll(async () => animations(page, 'card')).toEqual([])
  })

  test('refuses keyframe offsets out of order before binding anything, which animate() would throw on', async ({ page }) => {
    await open(page)
    expect(await page.evaluate<string>(`(() => { try { document.body.animate([{ offset: 0.9, opacity: 0 }, { offset: 0.1, opacity: 1 }], 100); return 'played' } catch (error) { return error.name } })()`)).toBe('TypeError')
    const errors = await page.evaluate<string[]>(`(() => {
      const errors = []
      const bad = { tree: 'page-1', id: 'bad', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [{ targets: ['panel'], at: 0, duration: 100, delay: 0, easing: 'linear', iterations: 1, direction: 'normal', keyframes: [{ offset: 0.9, opacity: 0 }, { offset: 0.1, opacity: 1 }] }], reducedMotion: 'opacity' }
      window.second = startInteractions({ version: 1, interactions: [bad] }, { onError: error => errors.push(error.code) })
      return errors
    })()`)
    // Refused as a whole while reading, so nothing was bound and nothing else reported.
    expect(errors).toEqual(['format'])
    expect(await page.evaluate<string>(`second.play('bad').then(() => 'nothing')`)).toBe('nothing')
  })

  test('rejects playInteraction of what isn\'t an action interaction, never throwing', async ({ page }) => {
    await open(page)
    expect(await page.evaluate<string>(`(() => { try { return runtime.play('lift').then(() => 'resolved', error => error.code) } catch { return 'threw' } })()`)).toBe('not-playable')
    expect(await page.evaluate<string>(`runtime.play('nope').then(() => 'resolved', error => error.code)`)).toBe('unknown')
  })

  test('stops: every animation cancelled, nothing answers any more', async ({ page }) => {
    await open(page)
    await page.locator('#menu').click()
    await page.evaluate('runtime.stop()')
    expect(await page.evaluate<number>('probe.total()')).toBe(0)
    await page.locator('#menu').click()
    await page.locator('#card').hover()
    expect(await page.evaluate<number>('probe.total()')).toBe(0)
  })
})
