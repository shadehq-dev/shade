import { px, ref } from '@shadecms/styles'
import { describe, expect, it } from 'vitest'
import type { Interaction } from './model'
import { fadeIn, ms, num, sheet, siteOptions } from './test-helpers'
import { MAX_ISSUES, MAX_SELF_STARTED_MS, MIN_REPEAT_MS, validateInteractions, type InteractionIssueCode } from './validate'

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

describe('validateInteractions (decision 0064)', () => {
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
    const big = sheet(Array.from({ length: 30 }, (_, index) => fadeIn({ id: `f${index}`, targets: Array.from({ length: 10_000 }, () => 'title') })))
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

  it('takes easings and directions from their lists, and no endless or uncounted repeats', () => {
    const timing = (extra: object) => fadeIn({ animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(400), ...extra } } })
    refused(timing({ easing: 'cubic-bezier(0,0,1,1)' }), 'value')
    refused(timing({ easing: 'steps(2)' }), 'value')
    refused(timing({ direction: 'reverse' }), 'value')
    for (const iterations of ['infinite', Infinity, 0, 11, 1.5]) refused(timing({ iterations }), iterations === 'infinite' || iterations === Infinity ? 'value' : 'range')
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

  it('lists at most MAX_ISSUES issues, and says how many more there were', () => {
    const many = Array.from({ length: 64 }, (_, index) => fadeIn({ id: `f${index}`, targets: ['a', 'b', 'c', 'd', 'e'] }))
    const result = validateInteractions(sheet(many), options)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.issues).toHaveLength(MAX_ISSUES + 1)
    expect(result.issues.at(-1)).toMatchObject({ code: 'too-large', message: expect.stringContaining('more issues') })
  })
})
