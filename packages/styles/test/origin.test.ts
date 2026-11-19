import { describe, expect, it } from 'vitest'
import { breakpointsInOrder, type StyleContext } from '../src/cascade.ts'
import { compileStyles } from '../src/compile.ts'
import { STATES, type State, type StyleSheet } from '../src/model.ts'
import { breakpointsReached, originOf, originsOf, type Editing, type StyledElement } from '../src/origin.ts'
import { treeHook, valueCss } from '../src/serialize.ts'
import { siteStyles, valid } from './testing/helpers.ts'
import { hex } from '../src/values.ts'

const styles = valid(siteStyles())
const card: StyledElement = { classes: ['card'] }
const button: StyledElement = { classes: ['button'] }
const editCard = (context: StyleContext & { container?: string } = {}): Editing => ({ source: { kind: 'class', id: 'card' }, ...context })
const editButton = (context: StyleContext = {}): Editing => ({ source: { kind: 'class', id: 'button' }, ...context })

describe('originOf', () => {
  it('says a value is set here', () => {
    const origin = originOf(styles, card, editCard(), 'padding-top')
    expect(origin.kind).toBe('here')
    expect(origin.value).toEqual({ kind: 'var', name: 'space-m' })
    expect(origin.overridden).toBe(false)
  })

  it('says a value comes from another breakpoint of the same class', () => {
    expect(originOf(styles, card, editCard({ breakpoint: 'mobile' }), 'background-color')).toMatchObject({ kind: 'breakpoint', from: { breakpoint: undefined } })
    expect(originOf(styles, card, editCard({ breakpoint: 'mobile' }), 'padding-top')).toMatchObject({ kind: 'here', value: { kind: 'length', value: 1, unit: 'rem' } })
    // Desktop-first, a phone shows the tablet's value.
    expect(originOf(styles, button, editButton({ breakpoint: 'mobile' }), 'background-color')).toMatchObject({ kind: 'breakpoint', from: { breakpoint: 'tablet' }, value: hex('#1d4ed8') })
  })

  it('says a hover value set at the base still wins on smaller screens', () => {
    const origin = originOf(styles, button, editButton({ breakpoint: 'tablet', state: 'hover' }), 'background-color')
    expect(origin).toMatchObject({ kind: 'breakpoint', from: { state: 'hover', breakpoint: undefined }, value: hex('#1e40af') })
    expect(origin.contributions.map(item => item.breakpoint ?? item.state ?? 'base')).toEqual(['base', 'tablet', 'hover'])
  })

  it('says a state starts from the value without it', () => {
    expect(originOf(styles, button, editButton({ state: 'hover' }), 'color')).toMatchObject({ kind: 'state', value: hex('#fff') })
  })

  it('says a value comes from a container query that holds', () => {
    expect(originOf(styles, card, editCard({ containers: ['card-wide'] }), 'padding-top')).toMatchObject({ kind: 'container', overridden: true })
    expect(originOf(styles, card, editCard({ container: 'card-wide' }), 'padding-top')).toMatchObject({ kind: 'here', value: { value: 2 } })
    expect(originOf(styles, card, editCard({ container: 'card-wide' }), 'color')).toMatchObject({ kind: 'breakpoint' })
  })

  it('says a value comes from another class, later in the cascade, and that the edited one is overridden', () => {
    const both: StyledElement = { classes: ['button', 'card'] }
    const origin = originOf(styles, both, editCard(), 'background-color')
    expect(origin).toMatchObject({ kind: 'class', from: { source: { kind: 'class', id: 'button' } }, overridden: true })
    // The order of the element's classes does not matter, only the sheet's.
    expect(originOf(styles, { classes: ['card', 'button'] }, editCard(), 'background-color').from?.source).toEqual({ kind: 'class', id: 'button' })
  })

  it('says local styles win over the class being edited', () => {
    const hero: StyledElement = { treeId: 'page-1', nodeId: 'hero01', classes: ['card'] }
    const editHero: Editing = { source: { kind: 'local', treeId: 'page-1', nodeId: 'hero01' } }
    expect(originOf(styles, hero, editCard(), 'background-color')).toMatchObject({ kind: 'local', overridden: true, value: hex('#ffffff') })
    expect(originOf(styles, hero, editHero, 'background-color')).toMatchObject({ kind: 'here' })
    expect(originOf(styles, hero, editHero, 'color')).toMatchObject({ kind: 'class', from: { source: { id: 'card' } } })
    // Another node's local styles never apply, nor a node with the same id in another tree (node ids are per tree).
    expect(originOf(styles, { treeId: 'page-1', nodeId: 'other', classes: ['card'] }, editCard(), 'background-color').kind).toBe('here')
    expect(originOf(styles, { treeId: 'page-2', nodeId: 'hero01', classes: ['card'] }, editCard(), 'background-color').kind).toBe('here')
    expect(originOf(styles, { nodeId: 'hero01', classes: ['card'] }, editCard(), 'background-color').kind).toBe('here')
  })

  it('says a class\'s breakpoint value wins over the node\'s own base value at that breakpoint', () => {
    const hero: StyledElement = { treeId: 'page-1', nodeId: 'hero01', classes: ['card'] }
    const sheet = valid({ ...siteStyles(), classes: [...siteStyles().classes.slice(0, 2), { id: 'pale', name: 'Pale', rules: [{ breakpoint: 'tablet', declarations: { 'background-color': hex('#eeeeee') } }] }] })
    const element = { ...hero, classes: ['card', 'pale'] }
    expect(originOf(sheet, element, { source: { kind: 'local', treeId: 'page-1', nodeId: 'hero01' } }, 'background-color')).toMatchObject({ kind: 'here', value: hex('#ffffff') })
    expect(originOf(sheet, element, { source: { kind: 'local', treeId: 'page-1', nodeId: 'hero01' }, breakpoint: 'tablet' }, 'background-color')).toMatchObject({ kind: 'class', from: { source: { id: 'pale' } }, value: hex('#eeeeee') })
  })

  it('counts the states that hold together: keyboard focus is focus too, a press is a hover too', () => {
    // The focus colour shows while editing keyboard focus, as the browser matches :focus with :focus-visible.
    expect(originOf(styles, button, editButton({ state: 'focus-visible' }), 'color')).toMatchObject({ kind: 'state', from: { state: 'focus' }, value: hex('#e0e7ff') })
    expect(originOf(styles, button, editButton({ state: 'focus' }), 'color')).toMatchObject({ kind: 'here', value: hex('#e0e7ff') })
    // A pointer press is over the element: the hover background shows.
    expect(originOf(styles, button, editButton({ state: 'active' }), 'background-color')).toMatchObject({ kind: 'state', from: { state: 'hover' } })
    // Given exactly: a keyboard press is focus and active, without hover.
    expect(originOf(styles, button, editButton({ state: 'active', states: ['focus', 'active'] }), 'background-color')).toMatchObject({ kind: 'state', from: { state: undefined } })
    expect(originOf(styles, button, editButton({ state: 'active', states: ['focus', 'active'] }), 'color').value).toEqual(hex('#e0e7ff'))
    // Hover alone stays hover alone.
    expect(originOf(styles, button, editButton({ state: 'hover' }), 'color')).toMatchObject({ kind: 'state', value: hex('#fff') })
  })

  it('follows a variable to its value in every mode', () => {
    const origin = originOf(styles, card, editCard(), 'background-color')
    expect(origin.variable).toEqual({
      name: 'surface',
      type: 'color',
      collection: 'colors',
      values: { light: hex('#F8FAFC'), dark: hex('#0f172a') },
      chain: ['surface', 'gray-50']
    })
  })

  it('says when nothing sets a value, and whether it is inherited', () => {
    expect(originOf(styles, card, editCard(), 'margin-top')).toMatchObject({ kind: 'none', value: null, from: null, inherits: false })
    expect(originOf(styles, card, editCard(), 'font-family')).toMatchObject({ kind: 'none', inherits: true })
  })

  it('counts the edited class as on the element, so adding it shows what it would do', () => {
    expect(originOf(styles, { classes: [] }, editCard(), 'padding-top').kind).toBe('here')
  })

  it('keeps pseudo-elements apart', () => {
    expect(originOf(styles, button, editButton({ pseudo: 'after' }), 'content').kind).toBe('here')
    expect(originOf(styles, button, editButton({ pseudo: 'after' }), 'color').kind).toBe('none')
    expect(originOf(styles, button, editButton(), 'content').kind).toBe('none')
  })

  it('gives every property set, by property', () => {
    expect([...originsOf(styles, button, editButton({ state: 'focus-visible' })).keys()].sort()).toEqual(['background-color', 'color', 'font-weight', 'outline-color', 'outline-style', 'outline-width'])
  })

  it('says which breakpoints a value reaches', () => {
    expect(breakpointsReached(styles, null)).toEqual(['tablet', 'mobile'])
    expect(breakpointsReached(styles, 'tablet')).toEqual(['tablet', 'mobile'])
    expect(breakpointsReached(styles, 'mobile')).toEqual(['mobile'])
  })
})

/*
 * The origin rules must tell what the browser does with the compiled CSS. This reads the compiler's output the way a
 * browser would (for this output's simple grammar: media and container queries, one class or attribute, a state, a
 * pseudo-element), and compares its winner with `originOf`'s for every element, context and property.
 */
interface Viewing { width: number, containerWidth: number, states: readonly string[], pseudo?: string }

function browserValues(css: string, element: StyledElement, viewing: Viewing): Map<string, string> {
  const values = new Map<string, string>()
  const conditionHolds = (condition: string) => {
    const width = condition.startsWith('@container') ? viewing.containerWidth : viewing.width
    return [...condition.matchAll(/\((min|max)-width:(\d+)px\)/g)].every(([, bound, px]) => bound === 'min' ? width >= Number(px) : width <= Number(px))
  }
  const selectorMatches = (selector: string) => {
    const match = /^(?:\.([\w-]+)|\[data-s="([0-9a-z]+):([\w-]+)"\])(?::where\(:([a-z-]+)\))?(?:::([a-z]+))?$/.exec(selector)
    if (!match) return false
    const [, classId, hook, nodeId, state, pseudo] = match
    const source = classId ? element.classes.includes(classId) : element.treeId !== undefined && hook === treeHook(element.treeId) && nodeId === element.nodeId
    // Every state that holds matches, as in the browser: :focus and :focus-visible together, say.
    return source && (!state || viewing.states.includes(state)) && (pseudo ?? undefined) === viewing.pseudo
  }
  let at = 0
  let condition = ''
  while (at < css.length) {
    if (css[at] === '}') {
      condition = ''
      at++
      continue
    }
    const open = css.indexOf('{', at)
    const head = css.slice(at, open)
    if (head.startsWith('@')) {
      condition = head
      at = open + 1
      continue
    }
    const close = css.indexOf('}', open)
    if ((!condition || conditionHolds(condition)) && selectorMatches(head)) {
      for (const declaration of css.slice(open + 1, close).split(';')) {
        const colon = declaration.indexOf(':')
        values.set(declaration.slice(0, colon), declaration.slice(colon + 1))
      }
    }
    at = close + 1
  }
  return values
}

describe('the origin rules agree with the compiled CSS', () => {
  function check(sheet: StyleSheet, widths: Record<string, number>) {
    const result = compileStyles(sheet)
    if (!result.ok) throw new Error('invalid')
    // The variables' blocks (`:root`, a mode's) match no element's selector, so the reader passes over them.
    const css = result.css
    const elements: StyledElement[] = [
      { classes: ['card'] }, { classes: ['button'] }, { classes: ['card', 'button'] },
      { treeId: 'page-1', nodeId: 'hero01', classes: ['card'] },
      // Only local styles: edited as the node's own.
      { treeId: 'page-1', nodeId: 'hero01', classes: [] },
      // The same node id in another tree: none of hero01's local styles.
      { treeId: 'page-2', nodeId: 'hero01', classes: ['button'] },
      { classes: ['card-grid', 'card'] }
    ]
    // Every set of states that may hold at once: the browser matches each state in it.
    const stateSets: State[][] = STATES.reduce<State[][]>((sets, state) => [...sets, ...sets.map(set => [...set, state])], [[]])
    let compared = 0
    for (const breakpoint of [null, ...breakpointsInOrder(sheet).map(item => item.id)]) {
      for (const states of stateSets) {
        for (const pseudo of [undefined, 'after'] as const) {
          for (const containerWidth of [300, 600]) {
            const containers = containerWidth >= 480 ? ['card-wide'] : []
            for (const element of elements) {
              const browser = browserValues(css, element, { width: breakpoint ? widths[breakpoint]! : widths.base!, containerWidth, states, pseudo })
              const source = element.classes[0] !== undefined
                ? { kind: 'class' as const, id: element.classes[0] }
                : { kind: 'local' as const, treeId: element.treeId!, nodeId: element.nodeId! }
              const editing: Editing = { source, breakpoint, state: states.at(-1), states, pseudo, containers }
              const origins = originsOf(sheet, element, editing)
              for (const property of new Set([...browser.keys(), ...origins.keys()])) {
                if (property === 'container') continue
                const origin = origins.get(property)
                expect(origin?.value ? valueCss(origin.value, property, { fluid: { minViewport: 375, maxViewport: 1440 } }) : undefined, `${JSON.stringify(element)} ${breakpoint} ${states.join('+')} ${pseudo} ${containerWidth} ${property}`).toBe(browser.get(property))
                compared++
              }
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(5000)
  }

  it('desktop-first', () => check(styles, { base: 1440, tablet: 991, mobile: 767 }))

  it('mobile-first', () => {
    const sheet = valid({ ...siteStyles(), base: 'mobile-first', breakpoints: [{ id: 'mobile', width: 480 }, { id: 'tablet', width: 768 }] })
    check(sheet, { base: 375, mobile: 480, tablet: 1024 })
  })
})
