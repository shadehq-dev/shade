import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { event, fakePage, node, type FakeAnimation, type FakeElement } from './fake-dom'
import { pageInteractions, serializePageInteractions } from './page'
import {
  bandsQuery, InteractionError, readPageInteractions, startInteractions, takesClicks,
  type PageInteraction, type PageInteractions, type PageStep
} from './runtime'
import { fadeIn, siteStyles } from './test-helpers'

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

describe('the interactions runtime (decision 0064)', () => {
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
    expect(reveal!.options).toEqual({ threshold: 0.5 })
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

  it('honours reduced motion: drops movement and keeps opacity and colours, shows the end, or skips', () => {
    const page = samplePage()
    page.reduceMotion(true)
    startInteractions(pageOf(
      interaction(),
      interaction({ id: 'end', targets: ['panel'], steps: [step({ targets: ['panel'], delay: 200, iterations: 2, direction: 'alternate' })], reducedMotion: 'end' }),
      interaction({ id: 'skip', targets: ['box'], steps: [step({ targets: ['box'] })], reducedMotion: 'skip' }),
      interaction({ id: 'moveOnly', targets: ['button'], steps: [step({ targets: ['button'], keyframes: [{ translate: [0, 'px', 10, 'px'] }, { scale: 2 }] })] })
    ), page.host)
    expect(last(page.title).keyframes).toEqual([{ opacity: 0, color: 'var(--brand)' }, { opacity: 1, color: 'var(--accent)' }])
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
    const bands = [{ min: 768, max: 991 }]
    const query = bandsQuery(bands)
    expect(query).toBe('(min-width: 768px) and (max-width: 991px)')
    page.media(query).matches = false
    startInteractions(pageOf(
      interaction({ bands }),
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: false }, targets: ['panel'], steps: [step({ targets: ['panel'] })], bands })
    ), page.host)
    expect(page.title.animations).toHaveLength(0)
    page.button.dispatchEvent(event('click'))
    expect(page.panel.animations).toHaveLength(0)
    page.media(query).set(true)
    page.button.dispatchEvent(event('click'))
    expect(states(page.panel)).toEqual(['running'])
    page.media(query).set(false)
    expect(last(page.panel).calls).toEqual(['cancel'])
    expect(bandsQuery([{ max: 767 }, { min: 992 }, {}])).toBe('(max-width: 767px), (min-width: 992px), all')
  })

  it('plays by id for playInteraction, from the element whose action plays it', async () => {
    const page = samplePage()
    const runtime = startInteractions(pageOf(
      interaction({ id: 'zoom', trigger: { on: 'action' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
      interaction({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 1 } }),
      interaction({ tree: 'card-component', id: 'zoom', trigger: { on: 'action' } })
    ), page.host)
    expect(() => runtime.play('nope')).toThrow(expect.objectContaining({ code: 'unknown' }))
    expect(() => runtime.play('zoom')).toThrow(expect.objectContaining({ code: 'ambiguous' }))
    expect(() => runtime.play('bar')).toThrow(expect.objectContaining({ code: 'not-playable' }))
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
    // Without an element, every one on the page.
    void runtime.play('zoom', { tree: 'page-1' })
    expect(first!.image.animations).toHaveLength(1)
    expect(second!.image.animations).toHaveLength(2)
  })

  it('cleans up on stop: no listener, observer, frame or animation is left', () => {
    const page = samplePage()
    const runtime = startInteractions(pageOf(
      interaction(),
      interaction({ id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], steps: [step({ targets: ['cardImage'] })] }),
      interaction({ id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], steps: [step({ targets: ['panel'] })], bands: [{ min: 768 }] }),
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

  it('does nothing outside a browser, and nothing but report JSON it cannot read', () => {
    expect(startInteractions(pageOf(interaction())).play('intro')).toBeInstanceOf(Promise)
    const page = samplePage()
    const runtime = startInteractions({ version: 1, interactions: [{ ...interaction(), extra: 1 }] }, page.host)
    expect(page.errors).toEqual([expect.objectContaining({ code: 'format' })])
    expect(page.title.animations).toHaveLength(0)
    return expect(runtime.play('intro')).resolves.toBeUndefined()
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
      item.bands = [{ min: 900, max: 100 }]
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
  const source = readFileSync(new URL('./runtime.ts', import.meta.url), 'utf8')

  it('imports nothing, so a renderer can bundle it alone and only for pages with interactions', () => {
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\brequire\(/)
  })

  it('turns nothing into code or markup, and never makes an element focusable or clickable', () => {
    for (const pattern of [/\beval\(/, /new Function/, /innerHTML/, /insertAdjacentHTML/, /setAttribute\(/, /\.tabIndex/, /'tabindex'/, /\.role\b/, /setTimeout\(\s*['"`]/, /\.style\./]) {
      expect(source, String(pattern)).not.toMatch(pattern)
    }
  })
})
