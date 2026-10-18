import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, test, type Page } from '../test'

/*
 * The interactions runtime (decision 0064, `@shadecms/interactions/runtime`) in a real browser: the Web Animations
 * API, the keyboard, hover and focus, an intersection observer and `prefers-reduced-motion`. The unit tests run it
 * on a fake DOM; this runs the same file, transpiled as it is (it imports nothing), on a page served from a made-up
 * origin, so it needs nothing of SHADE's server. The page's JSON is written as `serializePageInteractions` writes it.
 */

const ORIGIN = 'https://interactions.test'
const runtime = ts.transpileModule(readFileSync(new URL('../../packages/interactions/src/runtime.ts', import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }
}).outputText

const step = (targets: string[], keyframes: object[], duration = 200) => ({ targets, at: 0, duration, delay: 0, easing: 'ease-out', iterations: 1, direction: 'normal', keyframes })
const interactions = {
  version: 1,
  interactions: [
    { tree: 'page-1', id: 'intro', trigger: { on: 'load' }, targets: ['title'], steps: [step(['title'], [{ opacity: 0, translate: [0, 'px', 24, 'px'] }, { opacity: 1, translate: [0, 'px', 0, 'px'] }], 300)], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step(['panel'], [{ opacity: 0.2, scale: 0.9 }, { opacity: 1, scale: 1 }])], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'boxClick', trigger: { on: 'click', node: 'box', toggle: false }, targets: ['panel'], steps: [step(['panel'], [{ opacity: 0 }])], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['card'], steps: [step(['card'], [{ translate: [0, 'px', 0, 'px'] }, { translate: [0, 'px', -4, 'px'] }], 150)], reducedMotion: 'opacity' },
    { tree: 'page-1', id: 'reveal', trigger: { on: 'inView', node: 'later', threshold: 0.5, once: true }, targets: ['later'], steps: [step(['later'], [{ opacity: 0 }, { opacity: 1 }])], reducedMotion: 'skip' }
  ]
}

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
<script type="application/json" id="shade-interactions">${JSON.stringify(interactions).replace(/[<>&]/g, character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`)}</script>
<script>window.reported = []; addEventListener('error', event => reported.push(event.error && event.error.code))</script>
<script type="module">
import { startPageInteractions } from '/runtime.js'
window.runtime = startPageInteractions()
const parts = keyframe => Object.keys(keyframe).filter(key => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)).sort()
window.probe = {
  animations: id => document.getElementById(id).getAnimations().map(animation => ({ state: animation.playState, rate: animation.playbackRate, parts: animation.effect.getKeyframes().map(parts) })),
  opacity: id => getComputedStyle(document.getElementById(id)).opacity,
  total: () => document.getAnimations().length
}
window.ready = true
</script>
</body></html>`

interface Probe { state: string, rate: number, parts: string[][] }

/** Reads the page through its probe; strings, so this file needs no DOM types. */
const animations = (page: Page, id: string) => page.evaluate<Probe[]>(`probe.animations(${JSON.stringify(id)})`)
const opacity = (page: Page, id: string) => page.evaluate<string>(`probe.opacity(${JSON.stringify(id)})`)

async function open(page: Page) {
  await page.route(`${ORIGIN}/**`, route => route.request().url().endsWith('/runtime.js')
    ? route.fulfill({ contentType: 'text/javascript', body: runtime })
    : route.fulfill({ contentType: 'text/html', body: html }))
  await page.goto(`${ORIGIN}/`)
  await page.waitForFunction('window.ready === true')
}

test.describe('the interactions runtime in a browser (decision 0064)', () => {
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

  test('drops movement under reduced motion, keeps opacity, and skips what says skip', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page)
    expect((await animations(page, 'title'))[0]!.parts).toEqual([['opacity'], ['opacity']])
    await page.locator('#menu').click()
    await expect.poll(async () => (await animations(page, 'panel'))[0]?.parts).toEqual([['opacity'], ['opacity']])
    // Skipped: nothing hides it, nothing plays.
    expect(await opacity(page, 'later')).toBe('1')
    expect(await animations(page, 'later')).toEqual([])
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
