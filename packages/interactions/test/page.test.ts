import { LOCAL_STYLE_ATTRIBUTE, NODE_ID, TREE_ID, isName, px, ref } from '@shadestack/styles'
import { InteractionId, MAX_LOAD_INTERACTION_MS, SCHEMA_VERSION, removeNode, validateTree, type NodeTree } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import type { Interaction, SiteInteractions } from '../src/model.ts'
import {
  INTERACTION_ATTRIBUTE, interactionAttribute, interactionLookup, interactionNodes, interactionReferences, missingStyles,
  pageInteractionNodes, pageInteractions, serializePageInteractions, widthBands
} from '../src/page.ts'
import { PAGE_NAME, readPageInteractions, type PageInteractions } from '../src/runtime.ts'
import { el, fadeIn, ms, num, pageTree, sheet, siteOptions, siteStyles } from './testing/helpers.ts'
import { MAX_SELF_STARTED_MS, validateInteractions } from '../src/validate.ts'

const styles = siteStyles()

describe('a page\'s interactions (decision 0015)', () => {
  it('are null for a page without any, so it loads no runtime', () => {
    const site: SiteInteractions = { version: 1, trees: { 'page-1': [fadeIn()], 'page-2': [] } }
    expect(pageInteractions(site, ['page-2', 'page-3'], styles)).toBeNull()
    expect(pageInteractions(site, ['page-1'], styles)?.interactions).toHaveLength(1)
  })

  it('take the trees the page renders, with defaults filled in and times in milliseconds', () => {
    const card: Interaction = {
      id: 'lift',
      trigger: { on: 'hover', node: 'root' },
      targets: ['root'],
      animation: {
        kind: 'timeline',
        steps: [
          { keyframes: [{ scale: num(1) }, { scale: num(1.05), translateX: px(2) }], timing: { duration: { kind: 'time', value: 0.3, unit: 's' } } },
          { at: ms(100), keyframes: [{ backgroundColor: ref('brand'), rotate: { kind: 'angle', value: 0.1, unit: 'turn' }, blur: { kind: 'length', value: 0.5, unit: 'rem' } }], timing: { duration: ms(200), delay: ms(50), easing: 'linear', iterations: 2, direction: 'alternate' } }
        ]
      }
    }
    const site: SiteInteractions = {
      version: 1,
      trees: {
        'page-1': [fadeIn(), fadeIn({ id: 'tap', trigger: { on: 'click', node: 'menuButton' } }), fadeIn({ id: 'see', trigger: { on: 'inView', node: 'card', threshold: 0.2 } })],
        'card-component': [card],
        'other-page': [fadeIn()]
      }
    }
    const page = pageInteractions(site, ['page-1', 'card-component', 'page-1'], styles)!
    expect(page.interactions.map(item => `${item.tree}:${item.id}`)).toEqual(['page-1:fadeIn', 'page-1:tap', 'page-1:see', 'card-component:lift'])
    const [fade, tap, see, lift] = page.interactions
    expect(fade).toEqual({
      tree: 'page-1',
      id: 'fadeIn',
      trigger: { on: 'load' },
      targets: ['title'],
      steps: [{ targets: ['title'], at: 0, duration: 600, delay: 0, easing: 'ease-out-cubic', iterations: 1, direction: 'normal', keyframes: [{ opacity: 0, translate: [0, 'px', 24, 'px'] }, { opacity: 1, translate: [0, 'px', 0, 'px'] }] }],
      reducedMotion: 'opacity'
    })
    expect(tap!.trigger).toEqual({ on: 'click', node: 'menuButton', toggle: false })
    expect(see!.trigger).toEqual({ on: 'inView', node: 'card', threshold: 0.2, once: true })
    expect(lift!.steps).toEqual([
      { targets: ['root'], at: 0, duration: 300, delay: 0, easing: 'ease', iterations: 1, direction: 'normal', keyframes: [{ scale: 1 }, { scale: 1.05, translate: [2, 'px', 0, 'px'] }] },
      { targets: ['root'], at: 100, duration: 200, delay: 50, easing: 'linear', iterations: 2, direction: 'alternate', keyframes: [{ backgroundColor: 'brand', rotate: [0.1, 'turn'], blur: [0.5, 'rem'] }] }
    ])
  })

  it('turn a breakpoint scope into width bands, desktop-first and mobile-first', () => {
    // Desktop-first: tablet 991, mobile 767, drawn with the styles' (max-width) queries.
    expect(widthBands(styles, { base: true, breakpoints: [] })).toEqual([{ above: 991 }])
    expect(widthBands(styles, { base: false, breakpoints: ['tablet'] })).toEqual([{ above: 767, atMost: 991 }])
    expect(widthBands(styles, { base: false, breakpoints: ['mobile'] })).toEqual([{ atMost: 767 }])
    expect(widthBands(styles, { base: true, breakpoints: ['tablet', 'mobile'] })).toBeNull()
    // Mobile-first: tablet 768, desktop 992, with the styles' (min-width) queries.
    const mobile = siteStyles('mobile-first')
    expect(widthBands(mobile, { base: true, breakpoints: [] })).toEqual([{ below: 768 }])
    expect(widthBands(mobile, { base: false, breakpoints: ['tablet'] })).toEqual([{ atLeast: 768, below: 992 }])
    expect(widthBands(mobile, { base: false, breakpoints: ['desktop'] })).toEqual([{ atLeast: 992 }])
    // No breakpoints at all: the base is every width.
    expect(widthBands({ base: 'desktop-first', breakpoints: [] }, { base: true, breakpoints: [] })).toBeNull()
    // A breakpoint the styles no longer have is left out; with nothing left, the interaction is too.
    const site = sheet([fadeIn({ scope: { base: false, breakpoints: ['gone'] } }), fadeIn({ id: 'kept', scope: { base: false, breakpoints: ['gone', 'mobile'] } })])
    expect(pageInteractions(site, ['page-1'], styles)!.interactions.map(item => [item.id, item.bands])).toEqual([['kept', [{ atMost: 767 }]]])
  })

  it('serialise to JSON that cannot close the script element it stands in, and read back the same', () => {
    const page = pageInteractions(sheet([fadeIn()]), ['page-1'], styles)!
    const json = serializePageInteractions(page)
    expect(readPageInteractions(JSON.parse(json))).toEqual(page)
    // What validation lets through has no free text at all; the escaping holds even for what it never would.
    const crafted = { ...page, interactions: [{ ...page.interactions[0]!, id: '</script><script>alert(1)</script>&' }] } as PageInteractions
    const written = serializePageInteractions(crafted)
    const separators = String.fromCharCode(0x2028, 0x2029)
    const withSeparators = serializePageInteractions({ ...page, interactions: [{ ...page.interactions[0]!, id: separators }] } as PageInteractions)
    for (const text of [written, withSeparators]) {
      expect(text).not.toMatch(/[<>&]/)
      expect([...separators].some(character => text.includes(character))).toBe(false)
    }
    expect((JSON.parse(written) as PageInteractions).interactions[0]!.id).toBe('</script><script>alert(1)</script>&')
    expect(() => readPageInteractions(JSON.parse(written))).toThrow()
  })

  it('name the nodes a renderer marks, as <tree id>:<node id>', () => {
    const site = sheet([fadeIn(), fadeIn({ id: 'tap', trigger: { on: 'click', node: 'menuButton' }, targets: ['panel', 'title'] })])
    expect([...interactionNodes(site, 'page-1')].sort()).toEqual(['menuButton', 'panel', 'title'])
    expect([...interactionNodes(site, 'constructor')]).toEqual([])
    expect(interactionAttribute('page-1', 'title')).toBe('page-1:title')
    expect(INTERACTION_ATTRIBUTE).toBe('data-shade-interaction')
    // The styles' ids and the runtime's pattern agree, so a key always fits the runtime's selector.
    for (const sample of ['page-1', 'a_b', 'x'.repeat(64), 'a"b', 'a b', 'x'.repeat(65), '']) {
      expect(PAGE_NAME.test(sample), sample).toBe(isName(sample, TREE_ID))
      expect(PAGE_NAME.test(sample), sample).toBe(isName(sample, NODE_ID))
    }
  })

  it('list what a saved tree no longer has, so saving removes those interactions or refuses', () => {
    const site = sheet([fadeIn(), fadeIn({ id: 'tap', trigger: { on: 'click', node: 'menuButton' }, targets: ['panel'] })])
    const tree = pageTree()
    expect(interactionReferences(site, 'page-1', tree)).toEqual([])
    const removed = removeNode(tree, 'menuButton')
    expect(interactionReferences(site, 'page-1', removed)).toEqual([{ interaction: 'tap', node: 'menuButton' }])
    // And validation, which the save runs, refuses them too.
    expect(validateInteractions(site, { ...siteOptions(), trees: () => removed }).ok).toBe(false)
  })

  it('give a renderer the nodes to mark from what a page was published with (C7)', () => {
    const site: SiteInteractions = { version: 1, trees: { 'page-1': [fadeIn(), fadeIn({ id: 'tap', trigger: { on: 'click', node: 'menuButton' }, targets: ['panel'] })], 'card-component': [fadeIn({ targets: ['root'] })] } }
    const page = pageInteractions(site, ['page-1', 'card-component'], styles)!
    expect(pageInteractionNodes(page)).toEqual({ 'page-1': { title: true, menuButton: true, panel: true }, 'card-component': { root: true } })
  })

  it('say which breakpoints and colour variables they use that new styles no longer have (C7)', () => {
    const tinted = fadeIn({ id: 'tint', scope: { base: true, breakpoints: ['tablet'] }, animation: { kind: 'keyframes', keyframes: [{ backgroundColor: ref('brand') }, { color: ref('brand') }], timing: { duration: ms(300) } } })
    const site: SiteInteractions = { version: 1, trees: { 'page-1': [fadeIn(), tinted] } }
    expect(missingStyles(site, styles)).toEqual([])
    const without = { ...styles, breakpoints: styles.breakpoints.filter(breakpoint => breakpoint.id !== 'tablet'), variables: styles.variables.map(collection => ({ ...collection, variables: collection.variables.filter(variable => variable.name !== 'brand') })) }
    expect(missingStyles(site, without)).toEqual([{ tree: 'page-1', interaction: 'tint', breakpoint: 'tablet' }, { tree: 'page-1', interaction: 'tint', variable: 'brand' }])
  })
})

describe('interactions and the node tree agree', () => {
  const island = (interaction: string, on: 'click' | 'load' = 'click'): NodeTree => ({
    version: SCHEMA_VERSION,
    nodes: [{
      id: 'menu',
      type: 'island',
      render: 'client',
      children: [{ ...el('toggle', 'button', { type: 'button' }, [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: 'Menu' } } }]), events: [{ on, actions: [{ action: 'playInteraction', interaction }] }] }]
    }]
  })

  it('on what playInteraction may name: interactionLookup is validateTree\'s interactions option', () => {
    const site = sheet([fadeIn({ id: 'openMenu', trigger: { on: 'action' } })])
    expect(validateTree(island('openMenu'), { interactions: interactionLookup(site, 'page-1') }).ok).toBe(true)
    expect(validateTree(island('closeMenu'), { interactions: interactionLookup(site, 'page-1') }).ok).toBe(false)
    // Another tree's interaction is not this tree's.
    expect(validateTree(island('openMenu'), { interactions: interactionLookup(site, 'page-2') }).ok).toBe(false)
    expect(validateTree(island('constructor'), { interactions: interactionLookup(site, 'page-1') }).ok).toBe(false)
  })

  it('on what playInteraction may name: action interactions only, which play() plays within five seconds', () => {
    const site = sheet([
      fadeIn({ id: 'openMenu', trigger: { on: 'action' } }),
      fadeIn({ id: 'lift', trigger: { on: 'hover', node: 'card' }, animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(2000), iterations: 10 } } }),
      fadeIn({ id: 'bar', trigger: { on: 'scrollProgress', start: 0, end: 1 } }),
      fadeIn({ id: 'tap', trigger: { on: 'click', node: 'menuButton' } }),
      fadeIn({ id: 'intro' }),
      fadeIn({ id: 'seen', trigger: { on: 'inView', node: 'card', threshold: 0.5 } })
    ])
    expect(validateInteractions(site, siteOptions()).ok).toBe(true)
    const lookup = interactionLookup(site, 'page-1')
    for (const on of ['click', 'load'] as const) {
      expect(validateTree(island('openMenu', on), { interactions: lookup }).ok, on).toBe(true)
      // A hover's twenty seconds from an island's load, a scroll interaction that would fail every time it runs, or
      // what already starts by itself: refused.
      for (const id of ['lift', 'bar', 'tap', 'intro', 'seen']) {
        const result = validateTree(island(id, on), { interactions: lookup })
        expect(result.ok, `${id} on ${on}`).toBe(false)
      }
    }
  })

  it('an endless action: a click may play it, an island\'s load never, and the page\'s JSON keeps it endless', () => {
    const spin = fadeIn({ id: 'spin', trigger: { on: 'action' }, animation: { kind: 'keyframes', keyframes: [{ opacity: num(0.5) }, { opacity: num(1) }], timing: { duration: ms(1000), iterations: 'infinite', direction: 'alternate' } } })
    const site = sheet([spin])
    const lookup = interactionLookup(site, 'page-1')
    expect(lookup('spin')).toEqual({ duration: Infinity })
    expect(validateTree(island('spin', 'click'), { interactions: lookup }).ok).toBe(true)
    expect(validateTree(island('spin', 'load'), { interactions: lookup }).ok).toBe(false)
    const page = pageInteractions(site, ['page-1'], styles)!
    expect(readPageInteractions(JSON.parse(serializePageInteractions(page))).interactions[0]!.steps[0]!.iterations).toBe('infinite')
  })

  it('on what load may play in all: interactionLookup gives each one\'s time, and a chain is held to five seconds', () => {
    const site = sheet([
      fadeIn({ id: 'openMenu', trigger: { on: 'action' }, animation: { kind: 'keyframes', keyframes: [{ opacity: num(0) }, { opacity: num(1) }], timing: { duration: ms(3000) } } }),
      fadeIn({ id: 'wave', trigger: { on: 'action' }, animation: { kind: 'timeline', steps: [{ at: ms(500), keyframes: [{ opacity: num(1) }], timing: { duration: ms(400), delay: ms(100), iterations: 2 } }] } })
    ])
    expect(validateInteractions(site, siteOptions()).ok).toBe(true)
    expect(MAX_LOAD_INTERACTION_MS).toBe(MAX_SELF_STARTED_MS)
    const lookup = interactionLookup(site, 'page-1')
    expect(lookup('openMenu')).toEqual({ duration: 3000 })
    expect(lookup('wave')).toEqual({ duration: 1400 })
    expect(lookup('missing')).toBe(false)
    const chain = (on: 'click' | 'load', ...ids: string[]): NodeTree => ({
      version: SCHEMA_VERSION,
      nodes: [{
        id: 'menu',
        type: 'island',
        render: 'client',
        children: [{ ...el('toggle', 'button', { type: 'button' }, [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: 'Menu' } } }]), events: [{ on, actions: ids.map(interaction => ({ action: 'playInteraction' as const, interaction })) }] }]
      }]
    })
    expect(validateTree(chain('load', 'openMenu', 'wave'), { interactions: lookup }).ok).toBe(true)
    expect(validateTree(chain('load', 'openMenu', 'openMenu'), { interactions: lookup }).ok).toBe(false)
    expect(validateTree(chain('load', ...Array.from({ length: 16 }, () => 'wave')), { interactions: lookup }).ok).toBe(false)
    expect(validateTree(chain('click', 'openMenu', 'openMenu'), { interactions: lookup }).ok).toBe(true)
  })

  it('on what an interaction id is', () => {
    for (const id of ['openMenu', 'a-b_c', 'x'.repeat(64), 'x'.repeat(65), 'a b', 'a:b', '', 'constructor', '__proto__', 'hasOwnProperty']) {
      const ours = validateInteractions(sheet([fadeIn({ id })]), siteOptions()).ok
      expect(ours, id).toBe(InteractionId.safeParse(id).success)
    }
  })

  it('on the attribute only renderers write: an editor can set neither it nor the styles\' one', () => {
    for (const name of [INTERACTION_ATTRIBUTE, LOCAL_STYLE_ATTRIBUTE]) {
      const result = validateTree({ version: SCHEMA_VERSION, nodes: [{ id: 'n1', type: 'element', tag: 'div', attributes: { [name]: { kind: 'literal', value: 'page-1:title' } } }] })
      expect(result.ok, name).toBe(false)
    }
  })
})
