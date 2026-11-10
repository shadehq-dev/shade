import { px, ref } from '@shadestack/styles'
import { describe, expect, it } from 'vitest'
import { EASING_CURVES, flashing, type FlashStep } from '../src/flashes.ts'
import type { Interaction, InteractionKeyframe, TimelineStep, Trigger } from '../src/model.ts'
import { EASINGS } from '../src/runtime.ts'
import { el, fadeIn, ms, num, pauseControl, sheet, siteOptions } from './testing/helpers.ts'
import {
  hasPauseControl, inputProblem, LIMITS, MAX_ISSUES, MAX_SELF_STARTED_MS, MAX_VALUES, MIN_REPEAT_MS, validateInteractions, validateTreeInteractions,
  type InteractionIssueCode
} from '../src/validate.ts'

const options = siteOptions()

/** The issues of one interaction on the sample page, as `code path` pairs. */
function issues(interaction: unknown, given = options): string[] {
  const result = validateInteractions(sheet([interaction as Interaction]), given)
  return result.ok ? [] : result.issues.map(issue => `${issue.code} ${issue.path}`)
}

const refused = (interaction: unknown, code: InteractionIssueCode, given = options) => {
  const found = issues(interaction, given)
  expect(found.some(issue => issue.startsWith(`${code} `)), `${JSON.stringify(interaction).slice(0, 200)} → ${found.join('; ')}`).toBe(true)
}

/** `fadeIn` with its keyframes swapped for these. */
const withFrames = (...keyframes: unknown[]) => fadeIn({ animation: { kind: 'keyframes', keyframes: keyframes as never, timing: { duration: ms(400) } } })

describe('validateInteractions (decision 0015)', () => {
  it('accepts every trigger, keyframes and a timeline, and gives back a plain copy', () => {
    const interactions: Interaction[] = [
      fadeIn(),
      { id: 'lift', trigger: { on: 'hover', node: 'card' }, targets: ['card', 'cardImage'], animation: { kind: 'keyframes', keyframes: [{ scale: num(1) }, { scale: num(1.05), translateY: px(-4) }], timing: { duration: ms(200) } } },
      { id: 'open', trigger: { on: 'click', node: 'menuButton', toggle: true }, targets: ['panel'], animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1), backgroundColor: ref('brand') }], timing: { duration: ms(300) } } },
      { id: 'reveal', trigger: { on: 'inView', node: 'card', threshold: 0.4, once: false }, targets: ['card'], animation: { kind: 'keyframes', keyframes: [{ opacity: num(0), blur: px(8) }, { opacity: num(1), blur: px(0) }], timing: { duration: { kind: 'time', value: 1.2, unit: 's' } } }, reducedMotion: 'skip' },
      { id: 'progress', trigger: { on: 'scrollProgress', start: 0, end: 1 }, targets: ['hero'], animation: { kind: 'keyframes', keyframes: [{ rotate: { kind: 'angle', value: 0, unit: 'deg' } }, { rotate: { kind: 'angle', value: 0.5, unit: 'turn' } }], timing: { duration: ms(1000), easing: 'linear' } } },
      {
        id: 'intro',
        trigger: { on: 'action' },
        targets: ['title', 'cta'],
        animation: {
          kind: 'timeline',
          steps: [
            { keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(400) } },
            { targets: ['cta'], at: ms(300), keyframes: [{ translateX: { kind: 'length', value: -10, unit: '%' } }, { translateX: px(0), color: ref('accent') }], timing: { duration: ms(400), iterations: 2, direction: 'alternate', delay: ms(100) } }
          ]
        },
        scope: { base: true, breakpoints: ['tablet'] },
        reducedMotion: 'end'
      },
      { id: 'tick', trigger: { on: 'click', node: 'agree' }, targets: ['agree'], animation: { kind: 'keyframes', keyframes: [{ scale: num(1.2) }], timing: { duration: ms(150) } } },
      { id: 'more', trigger: { on: 'click', node: 'summary' }, targets: ['details'], animation: { kind: 'keyframes', keyframes: [{ opacity: num(0.5) }, { opacity: num(1) }], timing: { duration: ms(150) } } },
      { id: 'go', trigger: { on: 'click', node: 'cta' }, targets: ['cta'], animation: { kind: 'keyframes', keyframes: [{ opacity: num(0.5) }], timing: { duration: ms(150) } } }
    ]
    const input = sheet(interactions)
    const result = validateInteractions(input, options)
    expect(result.ok ? [] : result.issues).toEqual([])
    if (!result.ok) return
    expect(result.interactions).toEqual(input)
    expect(result.interactions).not.toBe(input)
  })

  it('refuses what is not plain JSON, too large, too deep or holds __proto__, before reading it', () => {
    const big = sheet(Array.from({ length: 40 }, (_, index) => fadeIn({ id: `f${index}`, targets: Array.from({ length: 10_000 }, () => 'title') })))
    expect(validateInteractions(big, options)).toMatchObject({ ok: false, issues: [{ code: 'too-large' }] })
    let deep: unknown = 'x'
    for (let level = 0; level < 100_000; level++) deep = [deep]
    expect(validateInteractions({ version: 1, trees: { 'page-1': deep } }, options)).toMatchObject({ ok: false, issues: [{ code: 'too-large' }] })
    expect(validateInteractions(JSON.parse('{"version":1,"trees":{"__proto__":[]}}'), options)).toMatchObject({ ok: false, issues: [{ code: 'structure', message: expect.stringContaining('__proto__') }] })
    expect(validateInteractions({ version: 1, trees: { 'page-1': [{ ...fadeIn(), id: 10n }] } }, options)).toMatchObject({ ok: false, issues: [{ message: 'Interactions are plain JSON data' }] })
    const throwing = { version: 1, get trees(): never {
      throw new Error('no')
    } }
    expect(validateInteractions(throwing, options).ok).toBe(false)
    expect(validateInteractions({ version: 2, trees: {} }, options)).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(validateInteractions({ version: 1, trees: {}, extra: true }, options)).toMatchObject({ ok: false, issues: [{ code: 'structure', path: 'extra' }] })
  })

  it('checks a plain copy: a getter or a Proxy cannot show the checks one value and the page another', () => {
    let reads = 0
    const frame = { get opacity() {
      reads++
      return reads === 1 ? num(0) : 'red;}*{display:none'
    } }
    const switching = fadeIn({ animation: { kind: 'keyframes', keyframes: [frame as never], timing: { duration: ms(300) } } })
    // The size check reads it once and sees a number; the copy reads it again and gets the text, which is what is
    // checked (and refused), never the caller's object.
    expect(validateInteractions(sheet([switching]), options)).toMatchObject({ ok: false, issues: [{ code: 'structure', path: 'trees.page-1.0.animation.keyframes.0.opacity' }] })
    const proxy = new Proxy(fadeIn(), { get: (target, key) => key === 'id' ? 'x' + Math.random().toString(36).slice(2, 6) : Reflect.get(target, key) })
    const proxied = validateInteractions(sheet([proxy]), options)
    if (proxied.ok) expect(proxied.interactions.trees['page-1']![0]).not.toBe(proxy)
  })

  it('denies by default: without the trees every interaction is refused, without the styles every scope and colour', () => {
    refused(fadeIn(), 'reference', { styles: options.styles } as never)
    refused(fadeIn({ scope: { base: true, breakpoints: [] } }), 'reference', { trees: options.trees } as never)
    refused(withFrames({ color: ref('brand') }), 'reference', { trees: options.trees } as never)
    const unknownTree = validateInteractions({ version: 1, trees: { 'page-2': [fadeIn()] } }, options)
    expect(unknownTree).toMatchObject({ ok: false, issues: [{ code: 'reference', path: 'trees.page-2', message: 'There is no tree page-2' }] })
  })

  it('refuses ids that are not names, and two interactions of a tree with one id', () => {
    for (const id of ['', 'a b', 'a"]', 'constructor', '__proto__', 'toString', 'x'.repeat(65), 7]) refused(fadeIn({ id: id as string }), 'name')
    const result = validateInteractions(sheet([fadeIn(), fadeIn()]), options)
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'duplicate', path: 'trees.page-1.1.id' }] })
    expect(validateInteractions({ version: 1, trees: { 'a:b': [] } }, options)).toMatchObject({ ok: false, issues: [{ code: 'name' }] })
    expect(validateInteractions({ version: 1, trees: { constructor: [] } }, options)).toMatchObject({ ok: false, issues: [{ code: 'name' }] })
    refused(fadeIn({ label: 'a\u0007b' }), 'structure')
  })

  it('refuses triggers and targets that are not elements of the tree', () => {
    refused(fadeIn({ targets: ['gone'] }), 'reference')
    refused(fadeIn({ targets: ['titleText'] }), 'trigger')
    refused(fadeIn({ targets: [] }), 'structure')
    refused(fadeIn({ targets: ['title', 'title'] }), 'duplicate')
    refused(fadeIn({ targets: Array.from({ length: 17 }, (_, index) => `n${index}`) }), 'too-large')
    refused(fadeIn({ trigger: { on: 'hover', node: 'gone' } }), 'reference')
    refused(fadeIn({ trigger: { on: 'inView', node: 'ctaText', threshold: 0.5 } }), 'trigger')
    refused(fadeIn({ trigger: { on: 'hover' } as never }), 'structure')
    refused(fadeIn({ trigger: { on: 'press' } as never }), 'value')
    refused(fadeIn({ trigger: { on: 'load', node: 'title' } as never }), 'structure')
    refused(fadeIn({
      animation: { kind: 'timeline', steps: [{ targets: ['cta'], keyframes: [{ opacity: num(1) }], timing: { duration: ms(100) } }] }
    }), 'reference')
  })

  it('refuses a click on what a keyboard cannot click: it never makes a div clickable', () => {
    for (const node of ['panel', 'card', 'plainLink', 'email', 'hero']) {
      const found = issues(fadeIn({ trigger: { on: 'click', node } }))
      expect(found, node).toContain('trigger trees.page-1.0.trigger.node')
    }
    for (const node of ['menuButton', 'cta', 'summary', 'agree']) expect(issues(fadeIn({ trigger: { on: 'click', node } })), node).toEqual([])
    refused(fadeIn({ trigger: { on: 'click', node: 'menuButton', toggle: 'yes' } as never }), 'value')
  })

  it('refuses CSS text where a typed value stands, and units, ranges and colours a part does not take', () => {
    refused(withFrames({ opacity: '0.5' }), 'structure')
    refused(withFrames({ opacity: num(2) }), 'range')
    refused(withFrames({ opacity: { kind: 'length', value: 1, unit: 'px' } }), 'structure')
    refused(withFrames({ translateX: '10px' }), 'structure')
    refused(withFrames({ translateX: { kind: 'length', value: 10, unit: 'fr' } }), 'unit')
    refused(withFrames({ translateX: { kind: 'length', value: 10, unit: 'px;color:red' } }), 'unit')
    refused(withFrames({ translateX: { kind: 'length', value: Number.NaN, unit: 'px' } }), 'value')
    refused(withFrames({ translateY: px(20_000) }), 'range')
    refused(withFrames({ scale: num(11) }), 'range')
    refused(withFrames({ rotate: { kind: 'angle', value: 4000, unit: 'deg' } }), 'range')
    refused(withFrames({ rotate: { kind: 'angle', value: 1, unit: 'rad' } }), 'unit')
    refused(withFrames({ blur: px(-1) }), 'range')
    refused(withFrames({ blur: { kind: 'length', value: 2, unit: '%' } }), 'unit')
    refused(withFrames({ color: { kind: 'color', hex: '#ff0000' } }), 'variable')
    refused(withFrames({ color: 'red' }), 'structure')
    refused(withFrames({ color: ref('gap') }), 'variable')
    refused(withFrames({ color: ref('missing') }), 'variable')
    refused(withFrames({ backgroundColor: ref('shade-consent') }), 'name')
    refused(withFrames({ backgroundColor: { kind: 'var', name: 'brand);x:url(//evil' } }), 'name')
    refused(withFrames({ width: px(10) }), 'structure')
    refused(withFrames({ transform: 'translate(1px)' }), 'structure')
    refused(withFrames({ offset: 0.2 }), 'value')
    refused(withFrames({ offset: 0.8, opacity: num(0) }, { offset: 0.2, opacity: num(1) }), 'range')
    refused(withFrames(...Array.from({ length: 9 }, () => ({ opacity: num(1) }))), 'too-large')
  })

  it('takes easings and directions from their lists, and no uncounted repeats', () => {
    const timing = (extra: object) => fadeIn({ animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(400), ...extra } } })
    refused(timing({ easing: 'cubic-bezier(0,0,1,1)' }), 'value')
    refused(timing({ easing: 'steps(2)' }), 'value')
    refused(timing({ direction: 'reverse' }), 'value')
    for (const iterations of ['forever', Infinity, 0, 11, 1.5]) refused(timing({ iterations }), iterations === 'forever' || iterations === Infinity ? 'value' : 'range')
    refused(timing({ duration: ms(-1) }), 'range')
    refused(timing({ duration: { kind: 'time', value: 30, unit: 's' } }), 'range')
    refused(timing({ duration: { kind: 'time', value: 1, unit: 'min' } }), 'value')
    refused(timing({ delay: '1s' }), 'structure')
  })

  it('stops what starts by itself within five seconds, and keeps repeats from flashing (WCAG 2.2.2, 2.3.1)', () => {
    const long = (on: Interaction['trigger'], duration: number, extra: object = {}) => fadeIn({ trigger: on, animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(duration), ...extra } } })
    for (const trigger of [{ on: 'load' }, { on: 'action' }, { on: 'inView', node: 'card', threshold: 0 }] as const) {
      expect(issues(long(trigger, MAX_SELF_STARTED_MS)), trigger.on).toEqual([])
      refused(long(trigger, MAX_SELF_STARTED_MS + 1), 'duration')
      refused(long(trigger, 2000, { iterations: 3 }), 'duration')
    }
    expect(issues(long({ on: 'hover', node: 'card' }, 8000))).toEqual([])
    refused(long({ on: 'hover', node: 'card' }, 15_000, { iterations: 2 }), 'duration')
    refused(long({ on: 'hover', node: 'card' }, MIN_REPEAT_MS - 1, { iterations: 2 }), 'duration')
    expect(issues(long({ on: 'hover', node: 'card' }, MIN_REPEAT_MS, { iterations: 2 }))).toEqual([])
    // A timeline counts until its last step ends.
    refused(fadeIn({ animation: { kind: 'timeline', steps: [{ at: ms(4800), keyframes: [{ opacity: num(1) }], timing: { duration: ms(300) } }] } }), 'duration')
  })

  describe('repeating forever (WCAG 2.2.2)', () => {
    const forever = (trigger: Trigger, extra: object = {}) => fadeIn({ trigger, animation: { kind: 'keyframes', keyframes: [{ rotate: { kind: 'angle', value: 0, unit: 'turn' } }, { rotate: { kind: 'angle', value: 1, unit: 'turn' } }], timing: { duration: ms(1000), easing: 'linear', iterations: 'infinite', ...extra } } })
    const selfStarted: Trigger[] = [{ on: 'load' }, { on: 'action' }, { on: 'inView', node: 'card', threshold: 0 }]
    const message = (interaction: Interaction, given = options) => {
      const result = validateInteractions(sheet([interaction]), given)
      return result.ok ? [] : result.issues.map(issue => issue.message)
    }

    it('plays forever on hover and focus, which end it', () => {
      expect(issues(forever({ on: 'hover', node: 'card' }))).toEqual([])
    })

    it('refuses what starts by itself without a pause control in its tree, and tells the editor to add one', () => {
      for (const trigger of selfStarted) {
        refused(forever(trigger), 'duration')
        expect(message(forever(trigger)).join(' '), trigger.on).toContain('add "Pause animations" to this page (Add element → Interactive)')
      }
    })

    it('allows it where the tree has a pause control that always renders', () => {
      const paused = siteOptions([pauseControl()])
      for (const trigger of selfStarted) expect(issues(forever(trigger), paused), trigger.on).toEqual([])
      const nested = siteOptions([el('bar', 'div', {}, [el('inner', 'p', {}, [pauseControl()])])])
      expect(issues(forever({ on: 'load' }), nested)).toEqual([])
    })

    it('counts a pause control only where it always shows: not in an If, a list, an island or what may hide', () => {
      const literal = <T>(value: T) => ({ kind: 'literal' as const, value })
      const hidden = [
        { id: 'cond', type: 'if', condition: literal(true), then: [pauseControl()] },
        { id: 'isl', type: 'island', render: 'server', children: [pauseControl()] },
        el('box', 'div', { hidden: true }, [pauseControl()]),
        el('more', 'details', {}, [pauseControl()])
      ] as const
      for (const node of hidden) {
        expect(hasPauseControl({ version: 1, nodes: [node] } as never), node.id).toBe(false)
      }
      expect(hasPauseControl({ version: 1, nodes: [el('top', 'header', {}, [pauseControl()])] } as never)).toBe(true)
    })

    it('never repeats forever on a click or the scroll, which have no end', () => {
      const paused = siteOptions([pauseControl()])
      refused(forever({ on: 'click', node: 'menuButton' }), 'duration', paused)
      refused(forever({ on: 'scrollProgress', start: 0, end: 1 }), 'duration', paused)
    })

    it('still holds a repeat to its shortest time, the rest of a timeline to its longest, and counts flashes', () => {
      const paused = siteOptions([pauseControl()])
      refused(forever({ on: 'hover', node: 'card' }, { duration: ms(MIN_REPEAT_MS - 1) }), 'duration')
      const timeline = (other: number) => fadeIn({ trigger: { on: 'load' }, animation: { kind: 'timeline', steps: [
        { keyframes: [{ scale: num(1.1) }], timing: { duration: ms(800), iterations: 'infinite', direction: 'alternate' } },
        { at: ms(1000), keyframes: [{ translateX: px(10) }], timing: { duration: ms(other) } }
      ] } })
      expect(issues(timeline(19_000), paused)).toEqual([])
      refused(timeline(19_001), 'duration', paused)
      // Opacity off and on twice in each 600 ms: past three flashes a second once it repeats.
      const blink = (duration: number) => fadeIn({ trigger: { on: 'hover', node: 'card' }, targets: ['cardImage'], animation: { kind: 'keyframes', keyframes: [0, 1, 0, 1, 0].map(value => ({ opacity: num(value) })), timing: { duration: ms(duration), easing: 'linear', iterations: 'infinite' } } })
      refused(blink(600), 'duration')
      // Slower, it never flashes.
      expect(issues(blink(1500))).toEqual([])
    })
  })

  it('counts the flashes of the interactions a tree plays on load together, since they start together (WCAG 2.3.1)', () => {
    // Each flashes twice in under a second, which is allowed; on the same node, starting together, they flash four times.
    const fade = fadeIn({ id: 'fade', animation: { kind: 'keyframes', keyframes: [0, 1, 0, 1, 0].map(value => ({ opacity: num(value) })), timing: { duration: ms(900), easing: 'linear' } } })
    const tint = fadeIn({ id: 'tint', animation: { kind: 'keyframes', keyframes: ['brand', 'accent', 'brand', 'accent', 'brand'].map(name => ({ backgroundColor: ref(name) })), timing: { duration: ms(900), easing: 'linear', delay: ms(112) } } })
    const treeIssues = (list: Interaction[]) => {
      const result = validateInteractions(sheet(list), options)
      return result.ok ? [] : result.issues.map(issue => `${issue.code} ${issue.path} ${issue.message.includes('plays on load') ? 'together' : ''}`.trim())
    }
    expect(treeIssues([fade])).toEqual([])
    expect(treeIssues([tint])).toEqual([])
    expect(treeIssues([fade, tint])).toEqual([expect.stringMatching(/^duration trees\.\S+ together$/)])
    // Started by a click, the second plays at another time: each counts on its own.
    expect(treeIssues([fade, { ...tint, trigger: { on: 'click', node: 'menuButton' } }])).toEqual([])
    // On different nodes, they don't add up.
    expect(treeIssues([fade, { ...tint, targets: ['cta'] }])).toEqual([])
  })

  it('counts flashes per change of opacity or a colour, within a repeat, across steps and through the easing (WCAG 2.3.1)', () => {
    /** Whether the interaction is refused for flashing (and not for anything else). */
    const flashes = (interaction: Interaction) => {
      const result = validateInteractions(sheet([interaction]), options)
      if (result.ok) return false
      expect(result.issues.map(issue => issue.code), JSON.stringify(result.issues)).toEqual(['duration'])
      expect(result.issues[0]!.message).toMatch(/back and forth more than 3 times/)
      return true
    }
    const alternating = (count: number, part: (index: number) => InteractionKeyframe = index => ({ opacity: num(index % 2) })) => Array.from({ length: count }, (_, index) => part(index))
    const frames = (keyframes: InteractionKeyframe[], duration: number, extra: object = {}, trigger: Trigger = { on: 'load' }) =>
      fadeIn({ trigger, animation: { kind: 'keyframes', keyframes, timing: { duration: ms(duration), ...extra } } })
    // Each repeat slow enough, but eight keyframes inside it going back and forth: about twenty flashes a second.
    expect(flashes(frames(alternating(8), 350, { iterations: 10 }))).toBe(true)
    // Eight in one quick run, no repeat at all.
    expect(flashes(frames(alternating(8), 100))).toBe(true)
    // Sixteen back-to-back steps of 50 ms, each a single change: counted across the steps of a node.
    const steps = (count: number, each: (index: number) => Partial<TimelineStep>): Interaction => fadeIn({
      targets: ['title', 'cta', 'menuButton', 'panel', 'card', 'cardImage', 'summary', 'details'],
      animation: { kind: 'timeline', steps: Array.from({ length: count }, (_, index) => ({ at: ms(index * 50), keyframes: [{ opacity: num(index % 2) }, { opacity: num(1 - index % 2) }], timing: { duration: ms(50) }, ...each(index) })) }
    })
    expect(flashes(steps(16, () => ({ targets: ['title'] })))).toBe(true)
    // The same timing fading eight different nodes in, one after the other, flashes nothing.
    const nodes = ['title', 'cta', 'menuButton', 'panel', 'card', 'cardImage', 'summary', 'details']
    expect(flashes(steps(8, index => ({ targets: [nodes[index]!], keyframes: [{ opacity: num(0) }, { opacity: num(1) }] })))).toBe(false)
    // Colours count as opacity does.
    expect(flashes(frames(alternating(8, index => ({ backgroundColor: ref(index % 2 ? 'brand' : 'accent') })), 600, {}, { on: 'click', node: 'menuButton' }))).toBe(true)
    expect(flashes(frames(alternating(4, index => ({ color: ref(index % 2 ? 'brand' : 'accent') })), 600, {}, { on: 'click', node: 'menuButton' }))).toBe(false)
    // Two keyframes at one offset are a jump, and a repeat starting over is one too.
    // 0 until a quarter, then 1 until half way, 0 again, then 1: three jumps.
    const jumps = [0, 0.25, 0.25, 0.5, 0.5, 0.75, 0.75, 1].map((offset, index) => ({ offset, opacity: num(Math.floor(index / 2) % 2) }))
    expect(flashes(frames(jumps, 400))).toBe(false)
    expect(flashes(frames(jumps, 400, { iterations: 2 }))).toBe(true)
    // The easing decides when keyframes are reached: `ease` crowds the middle ones together.
    expect(flashes(frames(alternating(8), 1400, { easing: 'linear' }))).toBe(false)
    expect(flashes(frames(alternating(8), 1400, { easing: 'ease' }))).toBe(true)
    // What doesn't turn back isn't a flash, however quick or long.
    expect(flashes(frames(Array.from({ length: 8 }, (_, index) => ({ opacity: num(index / 7) })), 200))).toBe(false)
    expect(flashes(frames([{ opacity: num(0) }, { opacity: num(1) }], 100))).toBe(false)
    expect(flashes(frames([{ opacity: num(0) }, { opacity: num(1) }], MIN_REPEAT_MS, { iterations: 10 }, { on: 'hover', node: 'card' }))).toBe(false)
    // Opacity and a colour changing together are one change each time.
    expect(flashes(frames(alternating(4, index => ({ opacity: num(index % 2), backgroundColor: ref(index % 2 ? 'brand' : 'accent') })), 700))).toBe(false)
    // Movement that doesn't hide the node isn't a flash.
    expect(flashes(frames(alternating(8, index => ({ translateX: px(index % 2 ? 4 : -4) })), 400))).toBe(false)
    // Following the scroll, a visitor can go through it in an instant: eight changes at all are too many.
    const scroll: Trigger = { on: 'scrollProgress', start: 0, end: 1 }
    expect(flashes(frames(alternating(8), 20_000, {}, scroll))).toBe(true)
    expect(flashes(frames(alternating(4), 1000, {}, scroll))).toBe(false)
  })

  it('counts what a node shows together: opacity, colours, movement that hides it, and its ancestors\' changes (WCAG 2.3.1)', () => {
    const flashes = (interaction: Interaction) => {
      const result = validateInteractions(sheet([interaction]), options)
      if (result.ok) return false
      expect(result.issues.map(issue => issue.code), JSON.stringify(result.issues)).toEqual(['duration'])
      expect(result.issues[0]!.message).toMatch(/back and forth more than 3 times/)
      return true
    }
    const linear = (duration: number, extra: object = {}) => ({ duration: ms(duration), easing: 'linear' as const, ...extra })
    const alternating = (count: number, part: (index: number) => InteractionKeyframe) => Array.from({ length: count }, (_, index) => part(index))
    /** Six opacity keyframes in a second (five changes), and four background ones from 100 ms (four, with the start). */
    const fade = (targets: string[]): TimelineStep => ({ targets, keyframes: alternating(6, index => ({ opacity: num(1 - index % 2) })), timing: linear(1000) })
    const background = (targets: string[], at = 100): TimelineStep => ({ targets, at: ms(at), keyframes: alternating(4, index => ({ backgroundColor: ref(index % 2 ? 'accent' : 'brand') })), timing: linear(600) })
    const timeline = (targets: string[], ...steps: TimelineStep[]): Interaction => fadeIn({ targets, animation: { kind: 'timeline', steps } })
    // Each on its own stays within three flashes a second; on one node, together, they don't.
    expect(flashes(timeline(['title'], fade(['title'])))).toBe(false)
    expect(flashes(timeline(['title'], background(['title'])))).toBe(false)
    expect(flashes(timeline(['title'], fade(['title']), background(['title'])))).toBe(true)
    expect(flashes(timeline(['title', 'cta'], fade(['title']), background(['cta'])))).toBe(false)
    // A node shows its ancestors' changes too: a card's fade and its image's background add up, within an interaction.
    expect(flashes(timeline(['card', 'cardImage'], fade(['card']), background(['cardImage'])))).toBe(true)
    expect(flashes(timeline(['card', 'cardImage'], fade(['cardImage']), background(['card'])))).toBe(true)
    const nested = validateInteractions(sheet([timeline(['card', 'cardImage'], fade(['card']), background(['cardImage']))]), options)
    expect(nested.ok ? '' : nested.issues[0]!.message).toMatch(/^What cardImage shows \(its opacity, background colour/)
    // Two interactions with their own triggers are counted apart; two that play on load start together (below).
    expect(validateInteractions(sheet([
      timeline(['card'], fade(['card'])),
      { ...timeline(['cardImage'], background(['cardImage'])), id: 'tint', trigger: { on: 'click', node: 'menuButton' } }
    ]), options).ok).toBe(true)
    expect(validateInteractions(sheet([
      timeline(['card'], fade(['card'])),
      { ...timeline(['cardImage'], background(['cardImage'])), id: 'tint' }
    ]), options).ok).toBe(false)
    // Changes that start within a few milliseconds of each other are seen as one.
    const both = (at: number): Interaction => timeline(['title'],
      { targets: ['title'], keyframes: alternating(7, index => ({ opacity: num(index % 2) })), timing: linear(1400) },
      { targets: ['title'], at: ms(at), keyframes: alternating(7, index => ({ backgroundColor: ref(index % 2 ? 'accent' : 'brand') })), timing: linear(1400) })
    expect(flashes(both(0))).toBe(false)
    expect(flashes(both(3))).toBe(false)
    expect(flashes(both(40))).toBe(true)
    // Scale reaching 0, and blur or translate far enough to hide the node, count as opacity 0 does.
    const frames = (keyframes: InteractionKeyframe[], duration: number, extra: object = {}) =>
      fadeIn({ animation: { kind: 'keyframes', keyframes, timing: { duration: ms(duration), ...extra } } })
    expect(flashes(frames(alternating(8, index => ({ scale: num(index % 2) })), 350, { iterations: 10 }))).toBe(true)
    expect(flashes(frames(alternating(8, index => ({ scale: num(index % 2 ? 1 : 0.8) })), 350, { iterations: 10 }))).toBe(false)
    expect(flashes(frames(alternating(8, index => ({ blur: px(index % 2 ? 0 : 40) })), 400))).toBe(true)
    expect(flashes(frames(alternating(8, index => ({ blur: px(index % 2 ? 0 : 2) })), 400))).toBe(false)
    expect(flashes(frames(alternating(8, index => ({ translateX: { kind: 'length', value: index % 2 ? 0 : 100, unit: 'vw' } })), 400))).toBe(true)
    expect(flashes(frames(alternating(8, index => ({ translateY: { kind: 'length', value: index % 2 ? 0 : -120, unit: '%' } })), 400))).toBe(true)
    expect(flashes(frames(alternating(8, index => ({ translateX: px(index % 2 ? 4 : -4) })), 400))).toBe(false)
    // Hiding by scale and by opacity are one count: four changes of each, interleaved, are eight.
    const scaleThenFade = timeline(['title'],
      { targets: ['title'], keyframes: alternating(5, index => ({ scale: num(index % 2) })), timing: linear(800) },
      { targets: ['title'], at: ms(100), keyframes: alternating(5, index => ({ opacity: num(1 - index % 2) })), timing: linear(800) })
    expect(flashes(scaleThenFade)).toBe(true)
  })

  it('reads the easings as their curves, and counts the turns of those that overshoot', () => {
    for (const [name, curve] of Object.entries(EASING_CURVES)) {
      const css = EASINGS[name as keyof typeof EASINGS]
      if (css.startsWith('cubic-bezier(')) expect(css, name).toBe(`cubic-bezier(${curve.join(',')})`)
    }
    expect(Object.keys(EASING_CURVES).sort()).toEqual(Object.keys(EASINGS).sort())
    const fade = (easing: FlashStep['easing']): FlashStep[] => [{ targets: ['title'], start: 0, duration: 200, iterations: 4, direction: 'alternate', easing, keyframes: [{ opacity: num(0) }, { opacity: num(1) }] }]
    expect(flashing(fade('linear'))).toBeNull()
    expect(flashing(fade('ease-out-back'))).toEqual({ node: 'title', parts: ['opacity'] })
    expect(flashing(fade('ease-in-back'))).toEqual({ node: 'title', parts: ['opacity'] })
  })

  it('checks thresholds and scroll ranges', () => {
    refused(fadeIn({ trigger: { on: 'inView', node: 'card', threshold: 2 } }), 'range')
    refused(fadeIn({ trigger: { on: 'inView', node: 'card', threshold: 0.5, once: 'no' } as never }), 'value')
    refused(fadeIn({ trigger: { on: 'scrollProgress', start: 0.6, end: 0.4 } }), 'range')
    refused(fadeIn({ trigger: { on: 'scrollProgress', start: -1, end: 0.4 } }), 'range')
    refused(fadeIn({ trigger: { on: 'scrollProgress', node: 'nope', start: 0, end: 1 } }), 'reference')
  })

  it('scopes to the styles\' breakpoints only, and to some width at least', () => {
    expect(issues(fadeIn({ scope: { base: false, breakpoints: ['mobile'] } }))).toEqual([])
    refused(fadeIn({ scope: { base: false, breakpoints: ['phone'] } }), 'reference')
    refused(fadeIn({ scope: { base: false, breakpoints: [] } }), 'reference')
    refused(fadeIn({ scope: { base: true, breakpoints: ['tablet', 'tablet'] } }), 'duplicate')
    refused(fadeIn({ scope: { base: true, breakpoints: ['(max-width: 1px)'] } }), 'reference')
    refused(fadeIn({ scope: { base: true } as never }), 'structure')
    refused(fadeIn({ reducedMotion: 'ignore' as never }), 'value')
  })

  it('fits one tree at every limit in MAX_VALUES, and validates a tree at a time', () => {
    const length = (value: number) => ({ kind: 'length' as const, value, unit: 'px' as const })
    const full = (index: number): InteractionKeyframe => ({
      offset: index / 7,
      opacity: num(1),
      translateX: length(1),
      translateY: length(2),
      scale: num(1),
      rotate: { kind: 'angle', value: 1, unit: 'deg' },
      blur: length(1),
      color: ref('brand'),
      backgroundColor: ref('brand')
    })
    const timing = { duration: ms(100), delay: ms(10), easing: 'ease' as const, iterations: 1, direction: 'normal' as const }
    const targets = Array.from({ length: LIMITS.targets }, (_, index) => `n${index}`)
    const largest = (id: string): Interaction => ({
      id,
      label: 'x'.repeat(LIMITS.labelLength),
      trigger: { on: 'scrollProgress', node: 'title', start: 0, end: 1 },
      targets,
      animation: { kind: 'timeline', steps: Array.from({ length: LIMITS.steps }, () => ({ targets, at: ms(0), keyframes: Array.from({ length: LIMITS.keyframes }, (_, index) => full(index)), timing })) },
      scope: { base: true, breakpoints: Array.from({ length: LIMITS.breakpoints }, (_, index) => `b${index}`) },
      reducedMotion: 'opacity'
    })
    const tree = sheet(Array.from({ length: LIMITS.perTree }, (_, index) => largest(`i${index}`)))
    expect(inputProblem(tree)).toBeNull()
    expect(MAX_VALUES).toBeGreaterThanOrEqual(300_000)
    // A tree at a time, as saving a tree does: the copy of its interactions, or the issues with their paths.
    const result = validateTreeInteractions('page-1', [fadeIn()], options)
    expect(result).toEqual({ ok: true, interactions: [fadeIn()] })
    expect(validateTreeInteractions('page-1', [fadeIn({ targets: ['gone'] })], options)).toMatchObject({ ok: false, issues: [{ code: 'reference', path: 'trees.page-1.0.targets.0' }] })
    expect(validateTreeInteractions('a b', [], options)).toMatchObject({ ok: false, issues: [{ code: 'name' }] })
  })

  it('lists at most MAX_ISSUES issues, and says how many more there were', () => {
    const many = Array.from({ length: 64 }, (_, index) => fadeIn({ id: `f${index}`, targets: ['a', 'b', 'c', 'd', 'e'] }))
    const result = validateInteractions(sheet(many), options)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.issues).toHaveLength(MAX_ISSUES + 1)
    expect(result.issues.at(-1)).toMatchObject({ code: 'too-large', message: expect.stringContaining('more issues') })
  })
})
