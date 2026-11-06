import { describe, expect, it } from 'vitest'
import { asFlag, binary, call, el, lit, not, path, show, when, words, introHead, labelledField, outcomes, routeCall, stateIs, themeBorder, themeButton, themeControl, themeHeading, themeIntroStyles } from '../build'

/*
 * The starter helpers (`@shadestack/plugin-sdk/build`) make what the shop's and the booking plugin's starters wrote
 * themselves: each case below states the tree or the declarations they produced, so a change shows here first.
 */
describe('the starter helpers', () => {
  const side = (name: string) => ({ [`border-${name}-width`]: { kind: 'length', value: 1, unit: 'px' }, [`border-${name}-style`]: { kind: 'keyword', value: 'solid' }, [`border-${name}-color`]: { kind: 'var', name: 'color-border' } })
  const fullBorder = { ...side('top'), ...side('right'), ...side('bottom'), ...side('left') }

  it('write formulas as the trees store them', () => {
    expect(stateIs('status', 'done')).toEqual(binary('==', path('state', 'status'), lit('done')))
    expect(asFlag(path('state', 'on'))).toEqual(binary('??', path('state', 'on'), lit(false)))
  })

  it('call a plugin’s own routes', () => {
    expect(routeCall('shop')('GET', '/product', { result: 'product' })).toEqual({ action: 'callRoute', plugin: 'shop', route: '/product', method: 'GET', result: 'product' })
    expect(routeCall('booking')('POST', '/book')).toEqual({ action: 'callRoute', plugin: 'booking', route: '/book', method: 'POST' })
  })

  it('build fields, outcomes and the intro as trees', () => {
    const control = el('name-control', 'input', [])
    expect(labelledField('name', { en: 'Name', nl: 'Naam' }, control)).toEqual(el('name', 'label', [el('name-words', 'span', [words('name-text', { en: 'Name', nl: 'Naam' })]), control]))
    const expression = path('state', 'message')
    expect(outcomes('out', 'status', { ok: { en: 'Done', nl: 'Klaar' }, failed: expression, custom: [el('x', 'b', [])] })).toEqual(
      el('out', 'output', [
        when('out-ok', stateIs('status', 'ok'), [words('out-ok-text', { en: 'Done', nl: 'Klaar' })]),
        when('out-failed', stateIs('status', 'failed'), [show('out-failed-text', expression)]),
        when('out-custom', stateIs('status', 'custom'), [el('x', 'b', [])])
      ])
    )
    expect(introHead('s')).toEqual(el('s-head', 'div', [
      when('s-headline-if', not(call('isEmpty', path('props', 'headline'))), [el('s-headline', 'h2', [show('s-headline-text', path('props', 'headline'))])]),
      when('s-intro-if', not(call('isEmpty', path('props', 'intro'))), [el('s-intro', 'p', [show('s-intro-text', path('props', 'intro'))])])
    ]))
  })

  it('declare the theme’s borders, headings, controls and buttons', () => {
    expect(themeBorder()).toEqual(fullBorder)
    expect(themeBorder(true)).toEqual(side('bottom'))
    expect(themeHeading('text-2xl')).toEqual({ 'font-family': { kind: 'var', name: 'font-heading' }, 'font-size': { kind: 'var', name: 'text-2xl' }, 'line-height': { kind: 'number', value: 1.15 }, 'text-wrap': { kind: 'keyword', value: 'balance' } })
    expect(Object.keys(themeControl())).toEqual(expect.arrayContaining(['padding-top', 'padding-left', 'border-top-width', 'border-left-color', 'border-top-left-radius', 'font-size']))
    expect(themeControl()).toMatchObject({ ...fullBorder, 'font-size': { kind: 'var', name: 'text-base' } })
    expect(themeButton(true)).toMatchObject({ 'font-weight': { kind: 'number', value: 600 }, 'background-color': { kind: 'var', name: 'color-primary' }, 'color': { kind: 'var', name: 'color-primary-contrast' } })
    expect(themeButton(true)).not.toHaveProperty('border-top-width')
    expect(themeButton(false)).toMatchObject({ ...fullBorder, 'font-weight': { kind: 'number', value: 600 } })
    expect(themeButton(false)).not.toHaveProperty('background-color')
  })

  it('style the intro’s nodes by id', () => {
    const styles = themeIntroStyles('grid')
    expect(Object.keys(styles)).toEqual(['grid-head', 'grid-headline', 'grid-intro'])
    expect(JSON.stringify(styles['grid-headline'])).toBe(JSON.stringify({ rules: [{ declarations: themeHeading('text-3xl') }] }))
  })
})
