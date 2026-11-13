import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { event, fakePage, FakeElement, FakeObserver, node, type FakeAnimation } from './testing/fake-dom.ts'
import { pageInteractions, serializePageInteractions, widthBands } from '../src/page.ts'
import {
  bandConditions, bootPageInteractions, computedOffsets, InteractionError, MOTION_EVENT, readPageInteractions, startInteractions, takesClicks,
  type InteractionHost, type PageInteraction, type PageInteractions, type PageStep, type WidthBand
} from '../src/runtime.ts'
import { fadeIn, siteStyles } from './testing/helpers.ts'

const step = (overrides: Partial<PageStep> = {}): PageStep => ({
  targets: ['title'],
  at: 0,
  duration: 400,
  delay: 0,
  easing: 'ease-out',
  iterations: 1,
  direction: 'normal',
  keyframes: [{ opacity: 0, translate: [0, 'px', 24, 'px'], scale: 0.9, rotate: [-5, 'deg'], blur: [4, 'px'], color: 'brand' }, { opacity: 1, translate: [0, 'px', 0, 'px'], scale: 1, rotate: [0, 'deg'], blur: [0, 'px'], color: 'accent' }],
  ...overrides
})

const interaction = (overrides: Partial<PageInteraction> = {}): PageInteraction => ({
  tree: 'page-1',
  id: 'intro',
  trigger: { on: 'load' },
  targets: ['title'],
  steps: [step()],
  reducedMotion: 'opacity',
  ...overrides
})

const pageOf = (...interactions: PageInteraction[]): PageInteractions => ({ version: 1, interactions })

/** A page with a title, a menu button and its panel, and two cards each with a button and an image. */
function samplePage() {
  const page = fakePage()
  const title = node('h1', 'page-1:title')
  const button = node('button', 'page-1:menuButton', { type: 'button' })
  const panel = node('div', 'page-1:panel')
  const cards = [0, 1].map(() => {
    const card = node('article', 'page-1:card')
    const more = node('button', 'page-1:more')
    const image = node('div', 'page-1:cardImage')
    card.append(more, image)
    return { card, more, image }
  })
  const box = node('div', 'page-1:box')
  page.body.append(title, button, panel, ...cards.map(item => item.card), box)
  return { ...page, title, button, panel, cards, box }
}

const states = (element: FakeElement) => element.animations.map(animation => animation.playState)
const last = (element: FakeElement): FakeAnimation => element.animations.at(-1)!

describe('the interactions runtime (decision 0015)', () => {
  it('plays load interactions on start, building keyframes from typed parts only', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction()), page.host)
    expect(page.title.animations).toHaveLength(1)
    const animation = last(page.title)
    expect(animation.keyframes).toEqual([
      { opacity: 0, translate: '0px 24px', scale: '0.9', rotate: '-5deg', filter: 'blur(4px)', color: 'var(--brand)' },
      { opacity: 1, translate: '0px 0px', scale: '1', rotate: '0deg', filter: 'blur(0px)', color: 'var(--accent)' }
    ])
    expect(animation.options).toEqual({ duration: 400, delay: 0, endDelay: 0, easing: 'ease-out', iterations: 1, direction: 'normal', fill: 'both' })
    expect(animation.playState).toBe('running')
    expect(page.errors).toEqual([])
  })

  it('keeps a timeline\'s steps together: each starts at its time, and all end together', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction({
      targets: ['title', 'panel'],
      steps: [
        step({ keyframes: [{ opacity: 0 }, { opacity: 1 }] }),
        step({ targets: ['panel'], at: 300, delay: 100, duration: 500, iterations: 2, direction: 'alternate', easing: 'ease-out-back', keyframes: [{ translate: [-10, '%', 0, 'px'], offset: 0 }, { translate: [0, 'px', 0, 'px'] }] })
      ]
    })), page.host)
    expect(last(page.title).options).toMatchObject({ delay: 0, duration: 400, endDelay: 1000 })
    expect(last(page.panel).options).toMatchObject({ delay: 400, duration: 500, iterations: 2, endDelay: 0, direction: 'alternate', easing: 'cubic-bezier(0.34,1.56,0.64,1)' })
    expect(last(page.panel).keyframes[0]).toEqual({ translate: '-10% 0px', offset: 0 })
  })

  it('plays hover on the pointer and on focus, and back when both have left', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] })), page.host)
    const [first, second] = page.cards
    expect(first!.image.animations).toHaveLength(0)
    first!.card.dispatchEvent(event('pointerenter'))
    expect(first!.image.animations).toHaveLength(1)
    // Only the hovered card's image, not the other card's.
    expect(second!.image.animations).toHaveLength(0)
    first!.card.dispatchEvent(event('focusin'))
    first!.card.dispatchEvent(event('pointerleave'))
    // Focus is still inside: it stays.
    expect(last(first!.image).calls).toEqual([])
    // Focus moving to an element inside the card doesn't count as leaving.
    first!.card.dispatchEvent(event('focusout', { relatedTarget: first!.more }))
    expect(last(first!.image).calls).toEqual([])
    first!.card.dispatchEvent(event('focusout', { relatedTarget: null }))
    expect(last(first!.image).calls).toEqual(['reverse'])
    expect(last(first!.image).playbackRate).toBe(-1)
    // From the keyboard alone: focus plays it forward again from where it is.
    first!.card.dispatchEvent(event('focusin'))
    expect(last(first!.image).calls).toEqual(['reverse', 'reverse'])
    expect(last(first!.image).playbackRate).toBe(1)
    expect(first!.image.animations).toHaveLength(1)
  })

  it('binds clicks only to elements that are already interactive, and never makes one clickable', () => {
    const page = samplePage()
    startInteractions(pageOf(
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ id: 'boxClick', trigger: { on: 'click', node: 'box', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] })
    ), page.host)
    // The div: reported, not bound, and left as it was (no tabindex, no role, no keyboard listener).
    expect(page.errors).toEqual([expect.objectContaining({ code: 'not-interactive' })])
    expect(page.errors[0]).toBeInstanceOf(InteractionError)
    expect([...page.box.listening.keys()]).toEqual([])
    expect(page.box.attributeWrites).toEqual([])
    page.box.dispatchEvent(event('click'))
    expect(page.panel.animations).toHaveLength(0)
    // The button: a browser clicks it from Enter and Space too, so a click listener is all it needs.
    expect([...page.button.listening.keys()]).toEqual(['click'])
    expect(page.button.attributeWrites).toEqual([])
    page.button.dispatchEvent(event('click'))
    expect(states(page.panel)).toEqual(['running'])
    page.button.dispatchEvent(event('click'))
    expect(last(page.panel).calls).toEqual(['reverse'])
    page.button.dispatchEvent(event('click'))
    expect(last(page.panel).calls).toEqual(['reverse', 'reverse'])
  })

  it('restarts a click interaction on every click unless it toggles', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction({ id: 'pulse', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] })), page.host)
    page.button.dispatchEvent(event('click'))
    page.button.dispatchEvent(event('click'))
    expect(page.panel.animations.map(animation => animation.calls)).toEqual([['cancel'], []])
  })

  it('knows what is already interactive', () => {
    const yes = [node('button', null), node('summary', null), node('a', null, { href: '/x' }), node('input', null, { type: 'checkbox' }), node('input', null, { type: 'Submit' })]
    const no = [node('div', null), node('a', null), node('input', null), node('input', null, { type: 'text' }), node('span', null, { tabindex: '0', role: 'button' }), node('label', null)]
    for (const element of yes) expect(takesClicks(element as unknown as Element), element.tagName).toBe(true)
    for (const element of no) expect(takesClicks(element as unknown as Element), element.tagName).toBe(false)
  })

  it('shows the first keyframe until in view, plays once there, and plays back on leaving unless once', () => {
    const page = samplePage()
    startInteractions(pageOf(
      interaction({ id: 'reveal', trigger: { on: 'inView', node: 'title', threshold: 0.5, once: true } }),
      interaction({ id: 'peek', trigger: { on: 'inView', node: 'panel', threshold: 0.25, once: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] })
    ), page.host)
    const [reveal, peek] = page.observers()
    expect(reveal!.options).toEqual({ threshold: [0, 0.5] })
    reveal!.report(page.title, 0)
    expect(states(page.title)).toEqual(['paused'])
    reveal!.report(page.title, 0.3)
    expect(states(page.title)).toEqual(['paused'])
    reveal!.report(page.title, 0.6)
    expect(states(page.title)).toEqual(['running'])
    expect(reveal!.observed.has(page.title)).toBe(false)
    peek!.report(page.panel, 0)
    peek!.report(page.panel, 1)
    peek!.report(page.panel, 0)
    expect(last(page.panel).calls).toEqual(['pause', 'play', 'reverse'])
  })

  it('follows the page\'s scroll and an element\'s way through the viewport, once per frame', () => {
    const page = samplePage()
    startInteractions(pageOf(
      interaction({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 0.5 }, steps: [step({ duration: 1000 })] }),
      interaction({ id: 'drift', trigger: { on: 'scrollProgress', node: 'panel', start: 0, end: 1 }, targets: ['panel'], steps: [step({ targets: ['panel'], duration: 1000 })] })
    ), page.host)
    // Shown where the page is at the start: the top.
    expect(last(page.title).currentTime).toBe(0)
    expect(last(page.title).playState).toBe('paused')
    page.scrollTo(500) // 500 of 2000 scrollable: 0.25 of the page, half way from 0 to 0.5
    page.scrollTo(600)
    expect(page.pendingFrames()).toBe(1)
    page.panel.rect = { top: 400, height: 200 }
    page.frame()
    expect(last(page.title).currentTime).toBeCloseTo(600)
    expect(last(page.panel).currentTime).toBeCloseTo(400) // (800 - 400) / (800 + 200)
    page.scrollTo(2000)
    page.frame()
    expect(last(page.title).currentTime).toBeCloseTo(1000)
  })

  it('honours reduced motion: drops movement, keeps opacity and colours and goes straight to the end, shows the whole end, or skips', () => {
    const page = samplePage()
    page.reduceMotion(true)
    startInteractions(pageOf(
      interaction(),
      interaction({ id: 'end', targets: ['panel'], steps: [step({ targets: ['panel'], delay: 200, iterations: 2, direction: 'alternate' })], reducedMotion: 'end' }),
      interaction({ id: 'skip', targets: ['box'], steps: [step({ targets: ['box'] })], reducedMotion: 'skip' }),
      interaction({ id: 'moveOnly', targets: ['button'], steps: [step({ targets: ['button'], keyframes: [{ translate: [0, 'px', 10, 'px'] }, { scale: 2 }] })] })
    ), page.host)
    expect(last(page.title).keyframes).toEqual([{ opacity: 0, color: 'var(--brand)' }, { opacity: 1, color: 'var(--accent)' }])
    // Nothing fades or changes colour over time either: straight to the end state.
    expect(last(page.title).options).toEqual({ duration: 0, iterations: 1, direction: 'normal', fill: 'both' })
    expect(last(page.panel).options).toEqual({ duration: 0, iterations: 2, direction: 'alternate', fill: 'both' })
    expect(last(page.panel).keyframes[0]).toHaveProperty('translate')
    expect(page.box.animations).toHaveLength(0)
    // Nothing left but movement: nothing plays.
    expect(page.button.animations).toHaveLength(0)
    // Read each time something plays: back to full motion.
    page.reduceMotion(false)
    const runtime = startInteractions(pageOf(interaction({ id: 'again', trigger: { on: 'action' } })), page.host)
    void runtime.play('again')
    expect(last(page.title).keyframes[0]).toHaveProperty('translate', '0px 24px')
  })

  it('plays only at the breakpoints it is scoped to, and stops when the page leaves them', () => {
    const page = samplePage()
    // Desktop-first, the tablet breakpoint (991, the next narrower one 767): where (max-width: 767px) doesn't match
    // and (max-width: 991px) does.
    const bands: WidthBand[] = [{ above: 767, atMost: 991 }]
    expect(bandConditions(bands[0]!)).toEqual([{ query: '(max-width: 991px)', not: false }, { query: '(max-width: 767px)', not: true }])
    // A phone: both match, so it isn't the tablet's width.
    page.media('(max-width: 767px)').matches = true
    page.media('(max-width: 991px)').matches = true
    startInteractions(pageOf(
      interaction({ bands }),
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })], bands })
    ), page.host)
    expect(page.title.animations).toHaveLength(0)
    page.button.dispatchEvent(event('click'))
    expect(page.panel.animations).toHaveLength(0)
    page.media('(max-width: 767px)').set(false)
    page.button.dispatchEvent(event('click'))
    expect(states(page.panel)).toEqual(['running'])
    page.media('(max-width: 991px)').set(false)
    expect(last(page.panel).calls).toEqual(['cancel'])
    expect(bandConditions({})).toEqual([])
    expect(bandConditions({ atLeast: 768, below: 992 })).toEqual([{ query: '(min-width: 768px)', not: false }, { query: '(min-width: 992px)', not: true }])
  })

  it('leaves no width between bands, fractional ones included, and agrees with the styles\' media queries', () => {
    // A matchMedia that answers as a browser at `width` does, for the queries the runtime and the styles write.
    const at = (width: number): InteractionHost['matchMedia'] => (query) => {
      const match = /^\((min|max)-width: ?(\d+)px\)$/.exec(query)
      if (!match) return { matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }
      const limit = Number(match[2])
      return { matches: match[1] === 'min' ? width >= limit : width <= limit, addEventListener: () => undefined, removeEventListener: () => undefined }
    }
    const holds = (band: WidthBand, width: number) => bandConditions(band).every(({ query, not }) => at(width)(query).matches !== not)
    for (const base of ['desktop-first', 'mobile-first'] as const) {
      const styles = siteStyles(base)
      const ids = styles.breakpoints.map(breakpoint => breakpoint.id)
      const scopes = [{ name: 'base', bands: widthBands(styles, { base: true, breakpoints: [] })! }, ...ids.map(id => ({ name: id, bands: widthBands(styles, { base: false, breakpoints: [id] })! }))]
      // The breakpoint whose styles apply at a width, from the styles' own queries: desktop-first the narrowest
      // `(max-width)` that matches, mobile-first the widest `(min-width)`.
      const applying = (width: number) => {
        const matching = styles.breakpoints.filter(breakpoint => base === 'desktop-first' ? width <= breakpoint.width : width >= breakpoint.width)
        if (!matching.length) return 'base'
        return matching.sort((a, b) => base === 'desktop-first' ? a.width - b.width : b.width - a.width)[0]!.id
      }
      for (const width of [320, 767, 767.5, 768, 768.4, 990.9, 991, 991.5, 992, 1440]) {
        const playing = scopes.filter(scope => scope.bands.some(band => holds(band, width))).map(scope => scope.name)
        expect(playing, `${base} at ${width}px`).toEqual([applying(width)])
      }
    }
  })

  it('plays by id for playInteraction, from the element whose action plays it', async () => {
    const page = samplePage()
    const runtime = startInteractions(pageOf(
      interaction({ id: 'zoom', trigger: { on: 'action' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
      interaction({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 1 } }),
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'], duration: 2000, iterations: 10 })] }),
      interaction({ id: 'tap', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ id: 'intro', trigger: { on: 'load' }, targets: ['box'], steps: [step({ targets: ['box'] })] }),
      interaction({ tree: 'card-component', id: 'zoom', trigger: { on: 'action' } })
    ), page.host)
    // Errors are rejections, never throws, so `play(id).catch(report)` sees every one.
    let thrown: unknown = null
    let attempts: Promise<void>[] = []
    try {
      attempts = ['nope', 'zoom', 'bar', 'lift', 'tap', 'intro'].map(id => runtime.play(id))
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeNull()
    const [nope, ambiguous, bar, lift, tap, intro] = attempts
    await expect(nope).rejects.toMatchObject({ code: 'unknown' })
    await expect(ambiguous).rejects.toMatchObject({ code: 'ambiguous' })
    await expect(bar).rejects.toMatchObject({ code: 'not-playable' })
    // Only `action` interactions: an island's load can't start a hover's twenty seconds, or a click's or load's motion.
    for (const other of [lift, tap, intro]) await expect(other).rejects.toBeInstanceOf(InteractionError)
    await expect(lift).rejects.toMatchObject({ code: 'not-playable' })
    expect(page.cards.every(card => card.image.animations.length === 0)).toBe(true)
    expect(page.panel.animations).toHaveLength(0)
    const [first, second] = page.cards
    const played = runtime.play('zoom', { tree: 'page-1', from: second!.more as unknown as Element })
    expect(first!.image.animations).toHaveLength(0)
    expect(second!.image.animations).toHaveLength(1)
    let done = false
    void played.then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    last(second!.image).finish()
    await played
    expect(done).toBe(true)
    // Without an element, every one on the page; the run from the second card gives way, so nothing piles up.
    void runtime.play('zoom', { tree: 'page-1' })
    expect(first!.image.animations).toHaveLength(1)
    expect(second!.image.animations).toHaveLength(2)
    expect(states(second!.image)).toEqual(['idle', 'running'])
  })

  it('never piles animations up from plays of different elements, and forgets elements gone from the page', () => {
    const page = samplePage()
    const runtime = startInteractions(pageOf(interaction({ id: 'zoom', trigger: { on: 'action' }, targets: ['title'] })), page.host)
    // Elements whose targets are the page's (the title): each play replaces the one before.
    for (let index = 0; index < 3; index++) void runtime.play('zoom', { from: node('div', null) as unknown as Element })
    expect(states(page.title)).toEqual(['idle', 'idle', 'running'])
    // An island that rendered again: its old button and title are gone, and so is their run once another plays.
    const island = () => {
      const root = node('div', null)
      const title = node('h1', 'page-1:title')
      const button = node('button', null)
      root.append(title, button)
      return { title, button }
    }
    const old = island()
    void runtime.play('zoom', { from: old.button as unknown as Element })
    expect(states(old.title)).toEqual(['running'])
    const fresh = island()
    void runtime.play('zoom', { from: fresh.button as unknown as Element })
    expect(states(old.title)).toEqual(['idle'])
    expect(states(fresh.title)).toEqual(['running'])
    // The page's title, still in the page, kept its run.
    expect(states(page.title)).toEqual(['idle', 'idle', 'running'])
  })

  it('keeps one run on targets that repeated trigger elements share, never rebuilding them every scroll frame', () => {
    const page = samplePage()
    page.cards[0]!.card.rect = { top: 100, height: 300 }
    page.cards[1]!.card.rect = { top: 500, height: 300 }
    // Both cards follow the scroll and both animate the page's one title: the second card's run takes it over, once.
    startInteractions(pageOf(interaction({ id: 'drift', trigger: { on: 'scrollProgress', node: 'card', start: 0, end: 1 }, steps: [step({ duration: 1000 })] })), page.host)
    const built = page.title.animations.length
    expect(built).toBeLessThanOrEqual(2)
    for (let y = 1; y <= 5; y++) {
      page.cards[1]!.card.rect = { top: 500 - y * 50, height: 300 }
      page.scrollTo(y * 50)
      page.frame()
    }
    expect(page.title.animations.length).toBe(built)
    expect(last(page.title).currentTime).toBeCloseTo((800 - 250) / (800 + 300) * 1000)
    expect(states(page.title).filter(state => state !== 'idle')).toHaveLength(1)
  })

  it('lets runs that share only some targets keep the rest, and takes a shared target back only when played again', () => {
    const page = samplePage()
    // Each card follows the scroll with its own image and the page's one title.
    startInteractions(pageOf(interaction({ id: 'drift', targets: ['title', 'cardImage'], trigger: { on: 'scrollProgress', node: 'card', start: 0, end: 1 }, steps: [step({ targets: ['title', 'cardImage'], duration: 1000 })] })), page.host)
    const counts = () => [page.title, ...page.cards.map(card => card.image)].map(element => element.animations.length)
    const built = counts()
    for (let y = 1; y <= 5; y++) {
      page.scrollTo(y * 50)
      page.frame()
    }
    expect(counts()).toEqual(built)
    expect(states(page.title).filter(state => state !== 'idle')).toHaveLength(1)
    for (const { image } of page.cards) expect(states(image).filter(state => state !== 'idle')).toHaveLength(1)
  })

  it('plays a shared target from the trigger element hovered last', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction({ id: 'lift', targets: ['title'], trigger: { on: 'hover', node: 'card' } })), page.host)
    const [first, second] = page.cards
    first!.card.dispatchEvent(event('pointerenter'))
    first!.card.dispatchEvent(event('pointerleave'))
    second!.card.dispatchEvent(event('pointerenter'))
    second!.card.dispatchEvent(event('pointerleave'))
    expect(states(page.title)).toEqual(['idle', 'running'])
    // The first card hovered again takes the title back, once.
    first!.card.dispatchEvent(event('pointerenter'))
    expect(states(page.title)).toEqual(['idle', 'idle', 'running'])
    expect(last(page.title).playbackRate).toBe(1)
  })

  it('keeps one run on targets that repeated inView elements share while the scroll looks at them again', () => {
    const page = samplePage()
    startInteractions(pageOf(interaction({ id: 'seen', trigger: { on: 'inView', node: 'card', threshold: 0.9, once: false } })), page.host)
    const [observer] = page.observers()
    for (const { card } of page.cards) card.rect = { top: 700, height: 300 }
    observer!.report(page.cards[0]!.card, 0.1)
    observer!.report(page.cards[1]!.card, 0.1)
    const built = page.title.animations.length
    expect(built).toBeLessThanOrEqual(2)
    // Partly in view, both are looked at again on every frame: neither rebuilds the title's animations.
    for (let y = 1; y <= 5; y++) {
      page.scrollTo(y)
      page.frame()
    }
    expect(page.title.animations.length).toBe(built)
  })

  it('counts a zero-height trigger as in view while its top is on the screen', () => {
    const page = samplePage()
    page.box.rect = { top: 300, height: 0 }
    startInteractions(pageOf(interaction({ id: 'mark', trigger: { on: 'inView', node: 'box', threshold: 0.5, once: false } })), page.host)
    const [observer] = page.observers()
    // The observer reports an element with no area at the edge of the screen or inside it as fully in view.
    observer!.report(page.box, 1)
    expect(states(page.title)).toEqual(['running'])
    // Scrolling while it stays on the screen doesn't play it back.
    page.box.rect = { top: 200, height: 0 }
    page.scrollTo(100)
    page.frame()
    expect(last(page.title).calls).not.toContain('reverse')
    // Off the top of the screen, it has left: it plays back.
    page.box.rect = { top: -10, height: 0 }
    page.scrollTo(310)
    page.frame()
    expect(last(page.title).calls).toContain('reverse')
  })

  it('cleans up on stop: no listener, observer, frame or animation is left', () => {
    const page = samplePage()
    const runtime = startInteractions(pageOf(
      interaction(),
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })], bands: [{ atLeast: 768 }] }),
      interaction({ id: 'reveal', trigger: { on: 'inView', node: 'box', threshold: 0, once: false }, targets: ['box'], steps: [step({ targets: ['box'] })] }),
      interaction({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 1 }, targets: ['title'] })
    ), page.host)
    page.button.dispatchEvent(event('click'))
    page.cards[0]!.card.dispatchEvent(event('pointerenter'))
    page.scrollTo(100)
    expect(page.pendingFrames()).toBe(1)
    runtime.stop()
    const listeners = [page.button, ...page.cards.map(item => item.card)].flatMap(element => [...element.listening.values()])
    expect(listeners.every(count => count === 0)).toBe(true)
    expect(page.media('(min-width: 768px)').listeners).toBe(0)
    expect(page.observers().every(observer => observer.disconnected)).toBe(true)
    expect(page.pendingFrames()).toBe(0)
    const animations = [page.title, page.panel, page.cards[0]!.image].flatMap(element => element.animations)
    expect(animations.length).toBeGreaterThan(0)
    expect(animations.every(animation => animation.playState === 'idle')).toBe(true)
    // Nothing answers any more.
    page.button.dispatchEvent(event('click'))
    page.scrollTo(300)
    expect(page.pendingFrames()).toBe(0)
    expect(page.panel.animations.filter(animation => animation.playState !== 'idle')).toHaveLength(0)
    return expect(runtime.play('intro')).resolves.toBeUndefined()
  })

  it('shows a section taller than the screen once enough of the screen is filled, whatever its threshold', () => {
    const page = samplePage()
    page.box.rect = { top: 900, height: 2400 } // three screens of 800
    page.title.rect = { top: 0, height: 400 }
    startInteractions(pageOf(
      interaction({ id: 'tall', trigger: { on: 'inView', node: 'box', threshold: 1, once: true }, targets: ['box'], steps: [step({ targets: ['box'] })] }),
      interaction({ id: 'half', trigger: { on: 'inView', node: 'title', threshold: 0.5, once: true } })
    ), page.host)
    const [tall, half] = page.observers()
    // A quarter of the screen: still its first keyframe.
    tall!.report(page.box, 200 / 2400)
    expect(states(page.box)).toEqual(['paused'])
    // Filling the screen it is a third of itself in view, which a threshold of 1 never reaches: it plays all the same.
    tall!.report(page.box, 800 / 2400)
    expect(states(page.box)).toEqual(['running'])
    // An element no taller than the screen keeps its own share: half of it, not half of the screen.
    half!.report(page.title, 0.4)
    expect(states(page.title)).toEqual(['paused'])
    half!.report(page.title, 0.5)
    expect(states(page.title)).toEqual(['running'])
  })

  it('looks again on scroll at what is partly in view, as the observer only reports its thresholds', () => {
    const page = samplePage()
    page.box.rect = { top: 600, height: 2400 }
    startInteractions(pageOf(interaction({ id: 'tall', trigger: { on: 'inView', node: 'box', threshold: 0.9, once: false }, targets: ['box'], steps: [step({ targets: ['box'] })] })), page.host)
    const [tall] = page.observers()
    tall!.report(page.box, 200 / 2400)
    expect(states(page.box)).toEqual(['paused'])
    // No threshold is crossed while it scrolls up to fill 90% of the screen; the scroll sees it.
    page.box.rect = { top: 50, height: 2400 }
    page.scrollTo(550)
    page.frame()
    expect(states(page.box)).toEqual(['running'])
    // Scrolled back to a sliver: it plays back (not once).
    page.box.rect = { top: 700, height: 2400 }
    page.scrollTo(-100)
    page.frame()
    expect(last(page.box).calls).toEqual(['pause', 'play', 'reverse'])
  })

  it('reads reduced motion every time something plays, also for animations built before it changed', () => {
    const page = samplePage()
    startInteractions(pageOf(
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'title' } }),
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 1 }, targets: ['box'], steps: [step({ targets: ['box'], duration: 1000 })] })
    ), page.host)
    const moves = (animation: FakeAnimation) => animation.keyframes.some(frame => 'translate' in frame)
    // Hover, then the visitor asks for less motion, then hover again: the movement is gone, and it goes straight to
    // the end.
    page.title.dispatchEvent(event('pointerenter'))
    last(page.title).currentTime = 300
    page.title.dispatchEvent(event('pointerleave'))
    expect(moves(last(page.title))).toBe(true)
    page.reduceMotion(true)
    page.title.dispatchEvent(event('pointerenter'))
    expect(page.title.animations).toHaveLength(2)
    expect(moves(last(page.title))).toBe(false)
    expect(last(page.title).options).toMatchObject({ duration: 0 })
    expect(last(page.title).calls).toEqual(['pause', 'play'])
    expect(page.title.animations[0]!.playState).toBe('idle')
    // A toggle opened with motion closes without it, and still closes (the toggle's place is kept).
    page.reduceMotion(false)
    page.button.dispatchEvent(event('click'))
    expect(moves(last(page.panel))).toBe(true)
    page.reduceMotion(true)
    page.button.dispatchEvent(event('click'))
    expect(moves(last(page.panel))).toBe(false)
    expect(last(page.panel).calls).toEqual(['pause', 'reverse'])
    // The scroll's animation, built at the start, follows the setting too.
    expect(moves(last(page.box))).toBe(true)
    page.scrollTo(100)
    page.frame()
    expect(moves(last(page.box))).toBe(false)
    // And back: motion again.
    page.reduceMotion(false)
    page.scrollTo(200)
    page.frame()
    expect(moves(last(page.box))).toBe(true)
  })

  it('keeps the offsets of what reduced motion leaves, so nothing is moved to the end or plays backwards', () => {
    const page = samplePage()
    page.reduceMotion(true)
    startInteractions(pageOf(
      interaction({ steps: [step({ keyframes: [{ opacity: 0 }, { translate: [0, 'px', 10, 'px'] }] })] }),
      interaction({ id: 'three', targets: ['panel'], steps: [step({ targets: ['panel'], keyframes: [{ opacity: 0 }, { scale: 2 }, { opacity: 0.5 }, { opacity: 1 }] })] })
    ), page.host)
    // Alone, a keyframe stands at 1, which would fade it from its own opacity to 0 instead of from 0.
    expect(last(page.title).keyframes).toEqual([{ opacity: 0, offset: 0 }])
    expect(last(page.panel).keyframes).toEqual([{ opacity: 0, offset: 0 }, { opacity: 0.5, offset: 2 / 3 }, { opacity: 1, offset: 1 }])
    expect(computedOffsets([{}])).toEqual([1])
    expect(computedOffsets([{}, { offset: 0.2 }, {}, {}, { offset: 0.8 }, {}])).toEqual([0, 0.2, 0.4, 0.6000000000000001, 0.8, 1])
  })

  it('reports an animation the browser refuses, and leaves the rest working and stoppable', () => {
    const page = samplePage()
    page.title.animateError = new TypeError('Offsets must be monotonically non-decreasing.')
    let runtime = startInteractions(pageOf(
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ id: 'broken' })
    ), page.host)
    expect(page.errors).toEqual([expect.objectContaining({ code: 'animation' })])
    expect(page.title.animations).toHaveLength(0)
    page.button.dispatchEvent(event('click'))
    expect(states(page.panel)).toEqual(['running'])
    runtime.stop()
    expect([...page.button.listening.values()].every(count => count === 0)).toBe(true)
    // From a listener it is reported too, never thrown out of it.
    page.errors.length = 0
    runtime = startInteractions(pageOf(interaction({ id: 'tapTitle', trigger: { on: 'click', node: 'menuButton', toggle: false } })), page.host)
    expect(() => page.button.dispatchEvent(event('click'))).not.toThrow()
    expect(page.errors).toEqual([expect.objectContaining({ code: 'animation' })])
    runtime.stop()
  })

  it('removes what it bound when starting fails part way, reports it and gives a runtime that does nothing', async () => {
    const page = samplePage()
    FakeObserver.failNext = new Error('no observer here')
    const runtime = startInteractions(pageOf(
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
      interaction(),
      interaction({ id: 'reveal', trigger: { on: 'inView', node: 'box', threshold: 0.5, once: true }, targets: ['box'], steps: [step({ targets: ['box'] })] }),
      interaction({ id: 'zoom', trigger: { on: 'action' } })
    ), page.host)
    expect(page.errors).toEqual([expect.objectContaining({ code: 'start', cause: expect.objectContaining({ message: 'no observer here' }) })])
    // The click and hover listeners bound before it failed are gone, and the load's animation is cancelled.
    const listeners = [page.button, ...page.cards.map(item => item.card)].flatMap(element => [...element.listening.values()])
    expect(listeners.length).toBeGreaterThan(0)
    expect(listeners.every(count => count === 0)).toBe(true)
    expect(states(page.title)).toEqual(['idle'])
    page.button.dispatchEvent(event('click'))
    expect(page.panel.animations).toHaveLength(0)
    await expect(runtime.play('zoom')).resolves.toBeUndefined()
  })

  it('does nothing outside a browser, and nothing but report JSON it cannot read', () => {
    expect(startInteractions(pageOf(interaction())).play('intro')).toBeInstanceOf(Promise)
    const page = samplePage()
    const runtime = startInteractions({ version: 1, interactions: [{ ...interaction(), extra: 1 }] }, page.host)
    expect(page.errors).toEqual([expect.objectContaining({ code: 'format' })])
    expect(page.title.animations).toHaveLength(0)
    return expect(runtime.play('intro')).resolves.toBeUndefined()
  })
})

describe('endless animations (WCAG 2.2.2)', () => {
  const spin = (overrides: Partial<PageInteraction> = {}) => interaction({
    id: 'spin',
    targets: ['box'],
    steps: [step({ targets: ['box'], duration: 1000, easing: 'linear', iterations: 'infinite', keyframes: [{ rotate: [0, 'turn'] }, { rotate: [1, 'turn'] }] })],
    ...overrides
  })
  /** `samplePage` with a pause control on it, as the page's renderer writes it. */
  const pausablePage = () => {
    const page = samplePage()
    page.body.append(node('shade-pause-motion', null))
    return page
  }

  it('repeats forever on hover, and stops when the pointer and focus leave', () => {
    const page = samplePage()
    startInteractions(pageOf(spin({ trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'], iterations: 'infinite' })] })), page.host)
    const image = page.cards[0]!.image
    page.cards[0]!.card.dispatchEvent(event('pointerenter'))
    expect(last(image).options).toMatchObject({ iterations: Infinity, endDelay: 0 })
    page.cards[0]!.card.dispatchEvent(event('pointerleave'))
    // It has no end to play back from: it stops, the element back to its styles.
    expect(last(image).calls).toEqual(['cancel'])
    page.cards[0]!.card.dispatchEvent(event('focusin'))
    expect(image.animations).toHaveLength(2)
    expect(last(image).playState).toBe('running')
  })

  it('plays what starts by itself forever only on a page with a pause control', () => {
    const bare = samplePage()
    startInteractions(pageOf(spin(), interaction()), bare.host)
    expect(bare.box.animations).toHaveLength(0)
    expect(bare.title.animations).toHaveLength(1)
    expect(bare.errors).toEqual([expect.objectContaining({ code: 'no-pause-control' })])

    const page = pausablePage()
    startInteractions(pageOf(spin()), page.host)
    expect(last(page.box).options).toMatchObject({ iterations: Infinity, endDelay: 0 })
    expect(page.errors).toEqual([])
  })

  it('never plays under reduced motion, whatever its choice, and stops or starts again when the setting changes', () => {
    const page = pausablePage()
    page.reduceMotion(true)
    startInteractions(pageOf(spin({ reducedMotion: 'end' })), page.host)
    expect(page.box.animations).toHaveLength(0)
    page.reduceMotion(false)
    expect(states(page.box)).toEqual(['running'])
    page.reduceMotion(true)
    expect(states(page.box)).toEqual(['idle'])
  })

  it('pauses: holds what repeats forever (and what starts later), finishes the rest, and resumes what it held', () => {
    const page = pausablePage()
    const runtime = startInteractions(pageOf(
      spin(),
      interaction(),
      spin({ id: 'hoverSpin', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'], iterations: 'infinite' })] })
    ), page.host)
    runtime.pause(true)
    expect(states(page.box)).toEqual(['paused'])
    expect(states(page.title)).toEqual(['finished'])
    const image = page.cards[0]!.image
    page.cards[0]!.card.dispatchEvent(event('pointerenter'))
    expect(states(image)).toEqual(['paused'])
    runtime.pause(false)
    expect(states(page.box)).toEqual(['running'])
    expect(states(image)).toEqual(['running'])
    expect(states(page.title)).toEqual(['finished'])
  })

  it('starts paused when the visitor paused on an earlier page, playing only what ends', () => {
    const page = pausablePage()
    const runtime = startInteractions(pageOf(spin(), interaction()), { ...page.host, motionPaused: () => true })
    expect(states(page.box)).toEqual(['paused'])
    expect(states(page.title)).toEqual(['running'])
    runtime.pause(false)
    expect(states(page.box)).toEqual(['running'])
  })

  it('reads repeating forever from the page\'s JSON only where a trigger ends it or a pause control may', () => {
    for (const trigger of [{ on: 'load' }, { on: 'hover', node: 'title' }, { on: 'inView', node: 'title', threshold: 0, once: true }, { on: 'action' }] as const) {
      expect(readPageInteractions(pageOf(spin({ trigger }))).interactions[0]!.steps[0]!.iterations, trigger.on).toBe('infinite')
    }
    expect(() => readPageInteractions(pageOf(spin({ trigger: { on: 'click', node: 'menuButton', toggle: false } })))).toThrow(/repeat forever/)
    expect(() => readPageInteractions(pageOf(spin({ steps: [step({ targets: ['box'], iterations: 'infinite' }), step({ targets: ['box'], at: 20_000, duration: 400 })] })))).toThrow(/at most/)
  })
})

describe('bootPageInteractions: the same start in every framework', () => {
  /** The fake page as the browser's globals: what `bootPageInteractions` and the runtime it starts read. */
  function bootedPage() {
    const page = samplePage()
    const observed: { callback: (records: MutationRecord[]) => void, disconnected: boolean }[] = []
    const fakeDocument = Object.assign(new EventTarget(), {
      body: page.body,
      documentElement: page.documentElement,
      querySelectorAll: (selector: string) => page.html.querySelectorAll(selector),
      getElementById: () => null
    })
    vi.stubGlobal('document', fakeDocument)
    vi.stubGlobal('window', Object.assign(page.window, { matchMedia: page.host.matchMedia, requestAnimationFrame: page.host.requestAnimationFrame, cancelAnimationFrame: page.host.cancelAnimationFrame }))
    vi.stubGlobal('requestAnimationFrame', page.host.requestAnimationFrame)
    vi.stubGlobal('cancelAnimationFrame', page.host.cancelAnimationFrame)
    vi.stubGlobal('reportError', page.host.onError)
    vi.stubGlobal('Element', FakeElement)
    vi.stubGlobal('MutationObserver', class {
      readonly entry: { callback: (records: MutationRecord[]) => void, disconnected: boolean }
      constructor(callback: (records: MutationRecord[]) => void) {
        observed.push(this.entry = { callback, disconnected: false })
      }

      observe() {}

      disconnect() {
        this.entry.disconnected = true
      }
    })
    /** What an island's `playInteraction` dispatches; it bubbles from the island to the document. */
    const islandAction = (detail: Record<string, unknown>) => fakeDocument.dispatchEvent(new CustomEvent('shade:interaction', { detail }))
    /** An island replacing `element` in its next view. */
    const replaced = (element: FakeElement) => {
      for (const observer of observed) observer.callback([{ removedNodes: [element], addedNodes: [] } as unknown as MutationRecord])
    }
    /** An island's next view putting `next` where `element` was. */
    const replace = (element: FakeElement, next: FakeElement) => {
      element.replaceWith(next)
      for (const observer of observed) observer.callback([{ removedNodes: [element], addedNodes: [next] } as unknown as MutationRecord])
    }
    /** A press of the pause control. */
    const pressPause = (paused: boolean) => fakeDocument.dispatchEvent(new CustomEvent(MOTION_EVENT, { detail: { paused } }))
    return { ...page, islandAction, replaced, replace, pressPause, observers: observed }
  }

  const zoom = () => pageOf(
    interaction({ id: 'zoom', trigger: { on: 'action' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
    interaction({ id: 'intro', trigger: { on: 'load' }, targets: ['title'], steps: [step()] })
  )

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts once the islands are ready, then plays what an island\'s playInteraction asks for, from its element', async () => {
    const page = bootedPage()
    let ready = () => {}
    const stop = bootPageInteractions({ interactions: zoom(), islandsReady: new Promise<void>((resolve) => {
      ready = resolve
    }) })
    const [first, second] = page.cards
    page.islandAction({ interaction: 'zoom', tree: 'page-1', from: second!.more })
    page.frame()
    expect(page.title.animations).toHaveLength(0)
    expect(second!.image.animations).toHaveLength(0)

    ready()
    await Promise.resolve()
    await Promise.resolve()
    page.frame()
    expect(page.title.animations).toHaveLength(1)
    page.islandAction({ interaction: 'zoom', tree: 'page-1', from: second!.more })
    expect(first!.image.animations).toHaveLength(0)
    expect(second!.image.animations).toHaveLength(1)
    // What isn't an interaction's id is ignored; what the page can't play is reported, never thrown from the listener.
    page.islandAction({ interaction: 42 })
    page.islandAction({ interaction: 'nope' })
    page.islandAction({ interaction: 'intro' })
    await Promise.resolve()
    expect(page.cards.flatMap(card => card.image.animations)).toHaveLength(1)
    expect(page.errors.map(error => error instanceof InteractionError && error.code)).toEqual(['unknown', 'not-playable'])
    stop()
  })

  it('binds again, once per frame, what an island put where an animated element was, and stops everything', async () => {
    const page = bootedPage()
    const stop = bootPageInteractions({ interactions: zoom() })
    await Promise.resolve()
    page.frame()
    expect(page.title.animations).toHaveLength(1)

    page.replaced(node('p', null))
    expect(page.pendingFrames()).toBe(0)
    const title = node('h1', 'page-1:title')
    page.replace(page.title, title)
    page.replaced(title)
    expect(page.pendingFrames()).toBe(1)
    page.frame()
    // The island's title gets its entrance; the one it replaced is let go.
    expect(states(title)).toEqual(['running'])
    expect(states(page.title)).toEqual(['idle'])

    // The pause control's press reaches the runtime.
    page.pressPause(true)
    expect(states(title)).toEqual(['finished'])

    stop()
    expect(page.observers.every(observer => observer.disconnected)).toBe(true)
    expect(states(title)).toEqual(['idle'])
    page.islandAction({ interaction: 'zoom', tree: 'page-1', from: page.cards[0]!.more })
    expect(page.cards.flatMap(card => card.image.animations)).toHaveLength(0)
  })

  /** `bootedPage` with a pause control, booted with `interactions` and run to its first frame. */
  async function booted(interactions: PageInteractions) {
    const page = bootedPage()
    page.body.append(node('shade-pause-motion', null))
    const stop = bootPageInteractions({ interactions })
    await Promise.resolve()
    page.frame()
    return { ...page, stop }
  }

  it('animates only what an island put on the page, never the load entrance of the rest again', async () => {
    const page = await booted(pageOf(
      interaction({ id: 'intro', trigger: { on: 'load' }, targets: ['title', 'cardImage'], steps: [step({ targets: ['title', 'cardImage'] })] }),
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] })
    ))
    expect(states(page.title)).toEqual(['running'])
    const [first, second] = page.cards
    const image = node('div', 'page-1:cardImage')
    page.replace(first!.image, image)
    page.frame()
    // The title plays on as it was: no second entrance, nothing asked of its animation.
    expect(states(page.title)).toEqual(['running'])
    expect(last(page.title).calls).toEqual([])
    expect(states(second!.image)).toEqual(['running'])
    // The island's new image gets its entrance.
    expect(states(image)).toEqual(['running'])
    // A new card is hovered like the others.
    const card = node('article', 'page-1:card')
    const cardImage = node('div', 'page-1:cardImage')
    card.append(node('button', 'page-1:more'), cardImage)
    page.replace(first!.card, card)
    page.frame()
    card.dispatchEvent(event('pointerenter'))
    expect(cardImage.animations.length).toBeGreaterThan(0)
    expect(last(cardImage).playState).toBe('running')
    expect(states(page.title)).toEqual(['running'])
    page.stop()
  })

  it('keeps an entrance that played once in view where it ended, after the visitor scrolled past it', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    const page = await booted(pageOf(interaction({ id: 'reveal', trigger: { on: 'inView', node: 'panel', threshold: 0.5, once: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })] })))
    const [reveal] = FakeObserver.made
    reveal!.report(page.panel, 1)
    expect(states(page.panel)).toEqual(['running'])
    page.replace(page.cards[0]!.image, node('div', 'page-1:cardImage'))
    page.frame()
    // Above the screen now: every observer reports it out of view. It stays where its entrance ended.
    for (const observer of FakeObserver.made) {
      observer.observe(page.panel)
      observer.report(page.panel, 0)
    }
    expect(states(page.panel)).toEqual(['running'])
    page.stop()
  })

  it('keeps endless motion paused on this page when the pause control could not keep the choice', async () => {
    vi.stubGlobal('localStorage', { getItem: () => {
      throw new Error('storage refused')
    } })
    const page = await booted(pageOf(interaction({
      id: 'spin',
      targets: ['box'],
      steps: [step({ targets: ['box'], duration: 1000, easing: 'linear', iterations: 'infinite', keyframes: [{ rotate: [0, 'turn'] }, { rotate: [1, 'turn'] }] })]
    })))
    expect(states(page.box)).toEqual(['running'])
    page.pressPause(true)
    expect(states(page.box)).toEqual(['paused'])
    page.replace(page.cards[0]!.image, node('div', 'page-1:cardImage'))
    page.frame()
    expect(states(page.box).filter(state => state !== 'idle')).toEqual(['paused'])
    page.stop()
  })
})

describe('readPageInteractions: the page\'s JSON is checked again in the browser', () => {
  const refuses = (change: (item: Record<string, unknown>) => void) => {
    const item = JSON.parse(JSON.stringify(interaction())) as Record<string, unknown>
    change(item)
    expect(() => readPageInteractions({ version: 1, interactions: [item] }), JSON.stringify(item).slice(0, 160)).toThrow(InteractionError)
  }
  const frame = (item: Record<string, unknown>) => ((item.steps as Record<string, unknown>[])[0]!.keyframes as Record<string, unknown>[])[0]!

  it('reads what pageInteractions writes, after serialising', () => {
    const page = pageInteractions({ version: 1, trees: { 'page-1': [fadeIn()] } }, ['page-1'], siteStyles())!
    expect(readPageInteractions(JSON.parse(serializePageInteractions(page)))).toEqual(page)
  })

  it('refuses strings that would leave their place: in a selector, a var(), a unit, an easing', () => {
    refuses((item) => {
      item.tree = 'page-1"],body,[x="'
    })
    refuses((item) => {
      item.targets = ['title"]']
    })
    refuses((item) => {
      frame(item).color = 'brand);background:url(//evil.example'
    })
    refuses((item) => {
      frame(item).color = 'shade-consent'
    })
    refuses((item) => {
      frame(item).translate = [0, 'px;color:red', 0, 'px']
    })
    refuses((item) => {
      frame(item).rotate = [1, 'rad']
    })
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.easing = 'cubic-bezier(0,0,1,1)'
    })
    refuses((item) => {
      frame(item).filter = 'url(#x)'
    })
    refuses((item) => {
      item.trigger = { on: 'click', node: 'menuButton', toggle: 'yes' }
    })
  })

  it('refuses keyframe offsets that go back, which animate() would throw on once something is bound', () => {
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.keyframes = [{ offset: 0.9, opacity: 0 }, { offset: 0.1, opacity: 1 }]
    })
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.keyframes = [{ offset: 0.5, opacity: 0 }, { opacity: 0.5 }, { offset: 0.2, opacity: 1 }]
    })
    const page = samplePage()
    startInteractions({ version: 1, interactions: [
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })] }),
      interaction({ steps: [step({ keyframes: [{ offset: 0.9, opacity: 0 }, { offset: 0.1, opacity: 1 }] })] })
    ] }, page.host)
    expect(page.errors).toEqual([expect.objectContaining({ code: 'format', message: expect.stringContaining('offsets in order') })])
    expect([...page.button.listening.keys()]).toEqual([])
    // Offsets that stay put are fine.
    expect(() => readPageInteractions(pageOf(interaction({ steps: [step({ keyframes: [{ offset: 0, opacity: 0 }, { offset: 0.5, opacity: 1 }, { offset: 0.5, opacity: 0 }, { opacity: 1 }] })] })))).not.toThrow()
  })

  it('refuses what starts by itself for longer than five seconds, as validation does', () => {
    for (const trigger of [{ on: 'load' }, { on: 'action' }, { on: 'inView', node: 'title', threshold: 0, once: true }] as const) {
      expect(() => readPageInteractions(pageOf(interaction({ trigger, steps: [step({ duration: 5000 })] })))).not.toThrow()
      expect(() => readPageInteractions(pageOf(interaction({ trigger, steps: [step({ duration: 2000, iterations: 3 })] })))).toThrow(/by itself/)
    }
    expect(() => readPageInteractions(pageOf(interaction({ trigger: { on: 'hover', node: 'title' }, steps: [step({ duration: 2000, iterations: 3 })] })))).not.toThrow()
  })

  it('refuses numbers that are not finite or out of range, and shapes it does not know', () => {
    refuses((item) => {
      frame(item).opacity = 2
    })
    refuses((item) => {
      frame(item).scale = 1e9
    })
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.iterations = 1.5
    })
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.duration = 100_000
    })
    refuses((item) => {
      (item.steps as Record<string, unknown>[])[0]!.targets = ['panel']
    })
    refuses((item) => {
      item.reducedMotion = 'ignore'
    })
    refuses((item) => {
      item.bands = [{ atLeast: 900, below: 100 }]
    })
    refuses((item) => {
      item.bands = [{ above: 991, atMost: 991 }]
    })
    refuses((item) => {
      item.bands = [{ min: 768 }]
    })
    refuses((item) => {
      item.bands = [{ atLeast: 767.5 }]
    })
    refuses((item) => {
      item.trigger = { on: 'scrollProgress', start: 0.5, end: 0.5 }
    })
    expect(() => readPageInteractions({ version: 2, interactions: [] })).toThrow(InteractionError)
    expect(() => readPageInteractions({ version: 1, interactions: [interaction(), interaction()] })).toThrow(/two interactions/)
    expect(() => readPageInteractions({ version: 1, interactions: Array.from({ length: 513 }, (_, index) => interaction({ id: `i${index}` })) })).toThrow(InteractionError)
  })
})

describe('the runtime file', () => {
  const source = readFileSync(new URL('../src/runtime.ts', import.meta.url), 'utf8')
  const format = readFileSync(new URL('../src/page-format.ts', import.meta.url), 'utf8')

  it('imports only the page format, which imports nothing, so a renderer can bundle it alone and only for pages with interactions', () => {
    expect([...source.matchAll(/^\s*import\s[^]*?from\s+'([^']+)'/gm)].map(match => match[1])).toEqual(['./page-format.ts'])
    expect(format).not.toMatch(/^\s*import\s/m)
    for (const file of [source, format]) expect(file).not.toMatch(/\brequire\(/)
  })

  it('turns nothing into code or markup, and never makes an element focusable or clickable', () => {
    for (const pattern of [/\beval\(/, /new Function/, /innerHTML/, /insertAdjacentHTML/, /setAttribute\(/, /\.tabIndex/, /'tabindex'/, /\.role\b/, /setTimeout\(\s*['"`]/, /\.style\./]) {
      expect(source, String(pattern)).not.toMatch(pattern)
      expect(format, String(pattern)).not.toMatch(pattern)
    }
  })
})
