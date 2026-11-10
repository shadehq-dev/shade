import { describe, expect, it } from 'vitest'
import { activeStates, breakpointsInOrder, cascadeOrder, IMPLIED_STATES, ruleApplies } from '../src/cascade.ts'
import { siteStyles, valid } from './testing/helpers.ts'

describe('the cascade', () => {
  const styles = valid(siteStyles())

  it('orders breakpoints by the base', () => {
    expect(breakpointsInOrder(styles).map(item => item.id)).toEqual(['tablet', 'mobile'])
    expect(breakpointsInOrder({ base: 'mobile-first', breakpoints: [{ id: 'desktop', width: 992 }, { id: 'tablet', width: 768 }] }).map(item => item.id)).toEqual(['tablet', 'desktop'])
  })

  it('orders states outermost, then base, breakpoints and container queries, then classes before local styles', () => {
    const order = cascadeOrder(styles).map(({ source, rule }) => [
      source.kind === 'class' ? source.id : `#${source.nodeId}`,
      rule.state ?? '-',
      rule.breakpoint ?? rule.container ?? 'base',
      rule.pseudo ?? '-'
    ].join(' '))
    expect(order).toEqual([
      'card-grid - base -',
      'card - base -',
      'button - base -',
      'button - base after',
      '#hero01 - base -',
      'button - tablet -',
      'card - mobile -',
      '#hero01 - mobile -',
      'card - card-wide -',
      'card hover base -',
      'button hover base -',
      'button focus base -',
      'button focus-visible base -',
      'button disabled base -'
    ])
  })

  it('applies a rule in a context: same pseudo-element, its state or none, breakpoints up to the one shown', () => {
    const [base, mobile, wide, hover] = styles.classes[1]!.rules
    const tablet = styles.classes[2]!.rules[1]!
    const after = styles.classes[2]!.rules[6]!
    expect(ruleApplies(styles, base!, {})).toBe(true)
    expect(ruleApplies(styles, base!, { breakpoint: 'mobile', state: 'hover' })).toBe(true)
    expect(ruleApplies(styles, base!, { pseudo: 'before' })).toBe(false)
    expect(ruleApplies(styles, mobile!, {})).toBe(false)
    expect(ruleApplies(styles, mobile!, { breakpoint: 'tablet' })).toBe(false)
    expect(ruleApplies(styles, mobile!, { breakpoint: 'mobile' })).toBe(true)
    // Desktop-first, a phone also gets the tablet's styles.
    expect(ruleApplies(styles, tablet, { breakpoint: 'mobile' })).toBe(true)
    expect(ruleApplies(styles, wide!, {})).toBe(false)
    expect(ruleApplies(styles, wide!, { containers: ['card-wide'] })).toBe(true)
    expect(ruleApplies(styles, hover!, {})).toBe(false)
    expect(ruleApplies(styles, hover!, { state: 'hover' })).toBe(true)
    expect(ruleApplies(styles, hover!, { state: 'focus' })).toBe(false)
    expect(ruleApplies(styles, after, { pseudo: 'after' })).toBe(true)
    expect(ruleApplies(styles, after, {})).toBe(false)
    expect(ruleApplies(styles, mobile!, { breakpoint: 'watch' })).toBe(false)
  })

  it('applies the rules of every state that holds: focus with focus-visible, hover with a press', () => {
    const [, , hover, focus, focusVisible] = styles.classes[2]!.rules
    expect(ruleApplies(styles, focus!, { state: 'focus-visible' })).toBe(true)
    expect(ruleApplies(styles, focusVisible!, { state: 'focus' })).toBe(false)
    expect(ruleApplies(styles, hover!, { state: 'active' })).toBe(true)
    expect(ruleApplies(styles, hover!, { state: 'active', states: ['focus', 'active'] })).toBe(false)
    expect(ruleApplies(styles, focus!, { state: 'active', states: ['focus', 'active'] })).toBe(true)
    expect(ruleApplies(styles, hover!, { states: ['hover'] })).toBe(true)
    expect(ruleApplies(styles, hover!, { state: 'disabled' })).toBe(false)
  })

  it('says which states hold, in cascade order, the edited one always among them', () => {
    expect(activeStates({})).toEqual([])
    expect(activeStates({ state: 'focus-visible' })).toEqual(['focus', 'focus-visible'])
    expect(activeStates({ state: 'active' })).toEqual(['hover', 'active'])
    expect(activeStates({ state: 'hover' })).toEqual(['hover'])
    expect(activeStates({ state: 'disabled', states: ['hover'] })).toEqual(['hover', 'disabled'])
    expect(activeStates({ states: ['active', 'focus', 'hover'] })).toEqual(['hover', 'focus', 'active'])
    expect(activeStates({ state: 'checked' })).toEqual(['checked'])
    expect(activeStates({ states: ['checked', 'hover', 'disabled'] })).toEqual(['hover', 'checked', 'disabled'])
    for (const [state, implied] of Object.entries(IMPLIED_STATES)) expect(implied).toContain(state)
  })

  it('applies mobile-first breakpoints from their width up', () => {
    const mobileFirst = valid({ ...siteStyles(), base: 'mobile-first', breakpoints: [{ id: 'mobile', width: 480 }, { id: 'tablet', width: 768 }] })
    const mobile = mobileFirst.classes[1]!.rules[1]!
    expect(ruleApplies(mobileFirst, mobile, { breakpoint: 'tablet' })).toBe(true)
    expect(ruleApplies(mobileFirst, mobile, { breakpoint: 'mobile' })).toBe(true)
    expect(ruleApplies(mobileFirst, mobile, {})).toBe(false)
  })
})
