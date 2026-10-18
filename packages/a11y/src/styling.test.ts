import { hex, keyword, px, ref, type Declarations, type StyleClass, type StyleSheet } from '@shadecms/styles'
import { describe, expect, it } from 'vitest'
import { checkPage, each, el, entry, iff, inMain, issuesOf, rulesOf, slot, txt, use } from './test-helpers'

/*
 * Contrast and focus, computed from the styles: in light and dark mode, at every breakpoint, on hover and on keyboard
 * focus, inside components and through every branch.
 */

/** A site with light and dark colours: `muted` reads well on `surface` in light mode and not in dark mode. */
function site(classes: StyleClass[], extra: Partial<StyleSheet> = {}): StyleSheet {
  return {
    version: 1,
    base: 'desktop-first',
    breakpoints: [{ id: 'mobile', label: 'Mobile', width: 767 }],
    variables: [{
      id: 'colors',
      modes: ['light', 'dark'],
      variables: [
        { name: 'ink', type: 'color', values: { light: hex('#111111'), dark: hex('#f5f5f5') } },
        { name: 'surface', type: 'color', values: { light: hex('#ffffff'), dark: hex('#111111') } },
        { name: 'muted', type: 'color', values: { light: hex('#595959'), dark: hex('#3a3a3a') } }
      ]
    }],
    classes,
    ...extra
  }
}

const style = (id: string, rules: StyleClass['rules']): StyleClass => ({ id, name: id, rules })
const card = style('card', [{ declarations: { 'background-color': ref('surface'), 'color': ref('ink') } }])
const p = (text: string, classes: string[] = [], id?: string) => el('p', {}, [txt(text, id)], { classes })
/** The texts that fail contrast, each once (a colour that fails in both modes fails twice). */
const failing = (report: ReturnType<typeof checkPage>) => [...new Set(issuesOf(report, 'contrast').map(issue => issue.nodeId))]

describe('contrast', () => {
  it('passes text that reads well in every mode', () => {
    const report = checkPage({ page: inMain(el('div', {}, [p('Readable')], { classes: ['card'] })), styles: site([card]) })
    expect(issuesOf(report, 'contrast')).toEqual([])
  })

  it('refuses text that fails in dark mode only, with the mode, ratio and what is needed', () => {
    const styles = site([card, style('muted', [{ declarations: { color: ref('muted') } }])])
    const report = checkPage({ page: inMain(el('div', {}, [p('Fine print', ['muted'], 'fine')], { classes: ['card'] })), styles })
    const issues = issuesOf(report, 'contrast')
    expect(issues).toMatchObject([{ severity: 'error', nodeId: 'fine', mode: 'dark', required: 4.5 }])
    expect(issues[0]!.ratio).toBeLessThan(2)
    expect(issues[0]!.message).toContain('in dark mode')
    expect(issues[0]!.message).toContain('"Fine print"')
  })

  it('uses 3:1 for large text: 24px, or 18.66px bold, and the browser\'s heading sizes', () => {
    // #949494 on white is about 3.03:1: enough for large text only.
    const styles = site([
      style('grey', [{ declarations: { color: hex('#949494') } }]),
      style('big', [{ declarations: { 'font-size': px(24) } }]),
      style('bold-19', [{ declarations: { 'font-size': px(19), 'font-weight': { kind: 'number', value: 700 } } }]),
      style('bold-18', [{ declarations: { 'font-size': px(18), 'font-weight': keyword('bold') } }])
    ])
    const text = (classes: string[], id: string) => p('Grey', classes, id)
    const report = checkPage({ page: inMain(text(['grey'], 'plain'), text(['grey', 'big'], 'big'), text(['grey', 'bold-19'], 'bold-19'), text(['grey', 'bold-18'], 'bold-18'), el('h2', {}, [txt('Heading', 'h2')], { classes: ['grey'] })), styles })
    expect(failing(report)).toEqual(['plain', 'bold-18'])
    expect(issuesOf(report, 'contrast').every(issue => issue.required === 4.5)).toBe(true)
  })

  it('checks every breakpoint', () => {
    const styles = site([style('hero', [{ declarations: { color: hex('#111111') } }, { breakpoint: 'mobile', declarations: { color: hex('#dddddd') } }])])
    const report = checkPage({ page: inMain(p('Hero text', ['hero'], 'hero')), styles })
    // A colour without a variable fails in light and dark mode alike.
    expect(issuesOf(report, 'contrast')).toMatchObject([{ nodeId: 'hero', breakpoint: 'mobile', mode: 'light' }, { nodeId: 'hero', breakpoint: 'mobile', mode: 'dark' }])
    expect(issuesOf(report, 'contrast')[0]!.message).toContain('at the Mobile breakpoint')
  })

  it('checks hover and keyboard focus where the styles change them', () => {
    const styles = site([
      style('button', [{ declarations: { 'background-color': hex('#1d4ed8'), 'color': hex('#ffffff') } }, { state: 'hover', declarations: { 'background-color': hex('#93c5fd') } }, { state: 'focus-visible', declarations: { 'outline-style': keyword('solid') } }]),
      style('link', [{ declarations: { color: hex('#1d4ed8') } }, { state: 'focus-visible', declarations: { color: hex('#bfdbfe') } }])
    ])
    const report = checkPage({ page: inMain(el('button', { type: 'button' }, [txt('Save', 'save')], { classes: ['button'] }), el('p', {}, [el('a', { href: '/x' }, [txt('Read more', 'more')], { classes: ['link'] })])), styles })
    expect([...new Set(issuesOf(report, 'contrast').map(issue => `${issue.nodeId} ${issue.state}`))]).toEqual(['save hover', 'more focus-visible'])
  })

  it('composites see-through backgrounds over what is behind them', () => {
    // White text on 50 % black over a white page: about 3.9:1.
    const styles = site([style('overlay', [{ declarations: { 'background-color': hex('#00000080'), 'color': hex('#ffffff') } }])])
    const report = checkPage({ page: inMain(el('div', {}, [p('Over the overlay', [], 'over')], { classes: ['overlay'] })), styles })
    const [issue] = issuesOf(report, 'contrast')
    expect(issue).toMatchObject({ nodeId: 'over' })
    expect(issue!.ratio).toBeGreaterThan(3.8)
    expect(issue!.ratio).toBeLessThan(4.1)
  })

  it('warns, without blocking, about text on a background image', () => {
    const styles = site([style('photo', [{ declarations: { 'background-image': { kind: 'image', path: '/media/hero.jpg' }, 'color': hex('#ffffff') } }])])
    const report = checkPage({ page: inMain(el('div', {}, [p('On the photo', [], 'photo-text')], { classes: ['photo'] })), styles })
    expect(issuesOf(report, 'contrast')).toEqual([])
    expect(issuesOf(report, 'contrast-unknown')).toMatchObject([{ severity: 'warning', nodeId: 'photo-text' }])
  })

  it('starts from the theme\'s text and background variables, in every mode', () => {
    const styles = site([], {
      variables: [{
        id: 'theme',
        modes: ['light', 'dark'],
        variables: [
          { name: 'color-text', type: 'color', values: { light: hex('#111111'), dark: hex('#222222') } },
          { name: 'color-background', type: 'color', values: { light: hex('#ffffff'), dark: hex('#111111') } }
        ]
      }]
    })
    const report = checkPage({ page: inMain(p('Body text', [], 'body')), styles })
    expect(issuesOf(report, 'contrast').filter(issue => issue.nodeId === 'body').map(issue => issue.mode)).toEqual(['dark'])
    // The page's own colours can be passed instead.
    expect(issuesOf(checkPage({ page: inMain(p('Body text')), styles, colors: { text: '#000000', background: '#ffffff' } }), 'contrast')).toEqual([])
  })

  it('reads a component\'s styles, with the instance\'s classes on its top element', () => {
    const styles = site([style('dark-box', [{ declarations: { 'background-color': hex('#111111') } }]), style('grey-text', [{ declarations: { color: hex('#444444') } }])])
    const components = { box: { nodes: [el('div', {}, [el('p', {}, [txt('Inside', 'inside')], { classes: ['grey-text'] })], { id: 'box-root' })] } }
    const report = checkPage({ page: inMain(use('box', { classes: ['dark-box'] }, 'box-1')), components, styles })
    expect(failing(report)).toEqual(['inside'])
    expect(issuesOf(report, 'contrast')[0]).toMatchObject({ component: 'box', treeId: 'box', instances: [{ nodeId: 'box-1' }] })
    // Without the instance's class the text stands on the page's white.
    expect(issuesOf(checkPage({ page: inMain(use('box')), components, styles }), 'contrast')).toEqual([])
  })

  it('checks slot content against the component\'s background around the slot', () => {
    const styles = site([style('dark-box', [{ declarations: { 'background-color': hex('#111111') } }])])
    const components = { panel: { nodes: [el('section', {}, [slot('body')], { classes: ['dark-box'] })] } }
    const report = checkPage({ page: inMain(use('panel', { slots: { body: [p('Dark on dark', [], 'slotted')] } })), components, styles })
    expect(failing(report)).toEqual(['slotted'])
    expect(issuesOf(report, 'contrast')[0]).toMatchObject({ treeId: 'page-1', instances: [] })
  })

  it('reads local styles by tree id and node id, so the same node id in another tree gets none', () => {
    const styles = site([], { local: { 'page-1': { box: { rules: [{ declarations: { 'background-color': hex('#111111') } }] } } } })
    const report = checkPage({ page: inMain(el('div', {}, [p('Text', [], 'local-text')], { id: 'box' })), styles })
    expect(failing(report)).toEqual(['local-text'])
    const components = { other: { nodes: [el('div', {}, [p('Text', [], 'component-text')], { id: 'box' })] } }
    expect(issuesOf(checkPage({ page: inMain(use('other')), components, styles }), 'contrast')).toEqual([])
  })

  it('checks texts in every branch and in a list\'s items', () => {
    const styles = site([style('dark', [{ declarations: { 'background-color': hex('#111111') } }])])
    const report = checkPage({ page: inMain(el('div', {}, [iff(entry('x'), [p('Then')], [p('Else', [], 'else-text')]), each([p('Item', [], 'item-text')])], { classes: ['dark'] })), styles })
    expect(failing(report)).toEqual([expect.any(String), 'else-text', 'item-text'])
  })

  it('skips disabled controls and hidden text', () => {
    const styles = site([style('pale', [{ declarations: { color: hex('#eeeeee') } }]), style('gone', [{ declarations: { display: keyword('none') } }])])
    const report = checkPage({ page: inMain(el('button', { type: 'button', disabled: true }, [txt('Off')], { classes: ['pale'] }), el('div', {}, [p('Gone', ['pale'])], { classes: ['gone'] })), styles })
    expect(issuesOf(report, 'contrast')).toEqual([])
  })
})

describe('focus styles', () => {
  const hover = { state: 'hover' as const, declarations: { 'background-color': hex('#1e40af'), 'color': hex('#ffffff') } }
  const base = { declarations: { 'background-color': hex('#1d4ed8'), 'color': hex('#ffffff') } }
  const button = (classes: string[], id = 'btn') => el('button', { type: 'button' }, [txt('Go')], { id, classes })

  it('refuses a hover style without a focus style', () => {
    const report = checkPage({ page: inMain(button(['primary'])), styles: site([style('primary', [base, hover])]) })
    expect(issuesOf(report, 'focus-style')).toMatchObject([{ severity: 'error', nodeId: 'btn' }])
  })

  it('passes a hover style with a visible focus or focus-visible style', () => {
    for (const declarations of <Declarations[]>[{ 'outline-style': keyword('solid'), 'outline-width': px(2) }, { 'box-shadow': { kind: 'shadow' as const, layers: [{ x: px(0), y: px(0), spread: px(3), color: hex('#93c5fd') }] } }, { 'background-color': hex('#172554') }]) {
      for (const state of ['focus', 'focus-visible'] as const) {
        const report = checkPage({ page: inMain(button(['primary'])), styles: site([style('primary', [base, hover, { state, declarations }])]) })
        expect(issuesOf(report, 'focus-style'), `${state} ${Object.keys(declarations).join()}`).toEqual([])
      }
    }
  })

  it('doesn\'t count a focus style that only removes the outline', () => {
    const styles = site([style('primary', [base, hover, { state: 'focus-visible', declarations: { 'outline-style': keyword('none') } }])])
    expect(rulesOf(checkPage({ page: inMain(button(['primary'])), styles }))).toEqual(['focus-style', 'focus-removed'])
  })

  it('refuses taking the focus outline away without showing focus another way', () => {
    const removed = site([style('bare', [{ declarations: { 'outline-style': keyword('none') } }])])
    expect(issuesOf(checkPage({ page: inMain(el('p', {}, [el('a', { href: '/x' }, [txt('Link')], { id: 'link', classes: ['bare'] })])), styles: removed }), 'focus-removed')).toMatchObject([{ nodeId: 'link' }])
    const zero = site([style('bare', [{ declarations: { 'outline-width': px(0) } }])])
    expect(issuesOf(checkPage({ page: inMain(button(['bare'])), styles: zero }), 'focus-removed')).toHaveLength(1)
    const replaced = site([style('bare', [{ declarations: { 'outline-style': keyword('none') } }, { state: 'focus-visible', declarations: { 'text-decoration-line': keyword('underline') } }])])
    expect(issuesOf(checkPage({ page: inMain(button(['bare'])), styles: replaced }), 'focus-removed')).toEqual([])
  })

  it('checks the outline at every breakpoint', () => {
    const styles = site([style('nav-link', [{ declarations: { color: hex('#111111') } }, { breakpoint: 'mobile', declarations: { 'outline-style': keyword('none') } }])])
    const report = checkPage({ page: inMain(el('p', {}, [el('a', { href: '/x' }, [txt('Link')], { classes: ['nav-link'] })])), styles })
    expect(issuesOf(report, 'focus-removed')).toMatchObject([{ breakpoint: 'mobile' }])
  })

  it('leaves alone what can\'t take focus, and checks a component\'s button with the instance\'s classes', () => {
    expect(rulesOf(checkPage({ page: inMain(el('div', {}, [txt('Card')], { classes: ['primary'] })), styles: site([style('primary', [base, hover])]) }))).toEqual([])
    const components = { cta: { nodes: [el('button', { type: 'button' }, [slot('label')], { id: 'cta-button' })] } }
    const report = checkPage({ page: inMain(use('cta', { classes: ['primary'], slots: { label: [txt('Buy')] } }, 'cta-1')), components, styles: site([style('primary', [base, hover])]) })
    expect(issuesOf(report, 'focus-style')).toMatchObject([{ nodeId: 'cta-button', component: 'cta', instances: [{ nodeId: 'cta-1' }] }])
  })
})
