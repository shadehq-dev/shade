import { hex, keyword, num, px, ref, type Declarations, type StyleClass, type StyleSheet } from '@shadestack/styles'
import type { TreeNode } from '@shadestack/tree'
import { describe, expect, it } from 'vitest'
import { checkPage, each, el, entry, iff, inMain, issuesOf, rulesOf, slot, txt, use } from './testing/helpers.ts'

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

  it('checks text on a background image against the colour below the image, and warns to check the image by hand', () => {
    const photo = { 'background-image': { kind: 'image' as const, path: '/media/hero.jpg' }, 'color': hex('#ffffff') }
    // With a dark colour below the photo (what shows while it loads), the text passes with a warning.
    const styles = site([style('photo', [{ declarations: { ...photo, 'background-color': hex('#111111') } }])])
    const report = checkPage({ page: inMain(el('div', {}, [p('On the photo', [], 'photo-text')], { classes: ['photo'] })), styles })
    expect(issuesOf(report, 'contrast')).toEqual([])
    expect(issuesOf(report, 'contrast-unknown')).toMatchObject([{ severity: 'warning', nodeId: 'photo-text' }])
    // Without one, white text stands on the page's white until the image loads (or when it doesn't): an error.
    const bare = checkPage({ page: inMain(el('div', {}, [p('On the photo', [], 'photo-text')], { classes: ['photo'] })), styles: site([style('photo', [{ declarations: photo }])]) })
    expect(issuesOf(bare, 'contrast')).toMatchObject([{ severity: 'error', nodeId: 'photo-text', ratio: 1 }, { mode: 'dark' }])
    expect(issuesOf(bare, 'contrast')[0]!.message).toContain('below its background image')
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

  it('checks a choice\'s text when it is checked: the label around a checked radio', () => {
    const choice = (declarations: Declarations) => site([style('choice', [{ declarations: { 'background-color': hex('#ffffff'), 'color': hex('#171717') } }, { state: 'checked', declarations }])])
    const page = inMain(el('label', {}, [el('input', { type: 'radio', name: 'a' }, []), el('span', {}, [txt('A business', 'business')])], { classes: ['choice'] }))
    const report = checkPage({ page, styles: choice({ 'background-color': hex('#171717') }) })
    expect(issuesOf(report, 'contrast')).toMatchObject([{ nodeId: 'business', state: 'checked' }, { mode: 'dark' }])
    expect(issuesOf(report, 'contrast')[0]!.message).toContain('when checked')
    expect(issuesOf(checkPage({ page, styles: choice({ 'background-color': hex('#171717'), 'color': hex('#ffffff') }) }), 'contrast')).toEqual([])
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

  it('warns about a hover style without a focus style of its own, and still publishes (decision 0016)', () => {
    const report = checkPage({ page: inMain(button(['primary'])), styles: site([style('primary', [base, hover])]) })
    expect(issuesOf(report, 'focus-style')).toMatchObject([{ severity: 'warning', nodeId: 'btn' }])
    expect(report.errors).toEqual([])
  })

  it('passes a hover style with a visible focus or focus-visible style', () => {
    for (const declarations of [{ 'outline-style': keyword('solid'), 'outline-width': px(2) }, { 'box-shadow': { kind: 'shadow' as const, layers: [{ x: px(0), y: px(0), spread: px(3), color: hex('#93c5fd') }] } }, { 'background-color': hex('#172554') }] as Declarations[]) {
      for (const state of ['focus', 'focus-visible'] as const) {
        const report = checkPage({ page: inMain(button(['primary'])), styles: site([style('primary', [base, hover, { state, declarations }])]) })
        expect(issuesOf(report, 'focus-style'), `${state} ${Object.keys(declarations).join()}`).toEqual([])
      }
    }
  })

  it('doesn\'t count a focus style that only removes the outline', () => {
    const styles = site([style('primary', [base, hover, { state: 'focus-visible', declarations: { 'outline-style': keyword('none') } }])])
    const report = checkPage({ page: inMain(button(['primary'])), styles })
    expect(rulesOf(report)).toEqual(['focus-removed', 'focus-style'])
    // The outline taken away with nothing else showing focus fails WCAG 2.4.7: still an error (decision 0016).
    expect(report.errors.map(issue => issue.rule)).toEqual(['focus-removed'])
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

describe('backgrounds the old check could be gamed with', () => {
  const gradient = (...colors: string[]) => ({ kind: 'gradient' as const, angle: 180, stops: colors.map(color => ({ color: hex(color) })) })
  const on = (classes: string[], text = 'Text', id = 'text') => inMain(el('div', {}, [p(text, [], id)], { classes }))

  it('reads a gradient as its colours: a one-colour gradient is that colour', () => {
    const styles = site([style('wrap', [{ declarations: { 'background-image': gradient('#ffffff', '#ffffff'), 'color': hex('#fefefe') } }])])
    const report = checkPage({ page: on(['wrap']), styles })
    expect(issuesOf(report, 'contrast')).toMatchObject([{ severity: 'error', nodeId: 'text', ratio: 1 }, { mode: 'dark' }])
    expect(issuesOf(report, 'contrast-unknown')).toEqual([])
  })

  it('takes the worst point of a gradient, also between its stops, in every mode', () => {
    // White text on a dark gradient passes; grey text on black to white fails somewhere along it.
    expect(issuesOf(checkPage({ page: on(['dark']), styles: site([style('dark', [{ declarations: { 'background-image': gradient('#000000', '#1e3a8a'), 'color': hex('#ffffff') } }])]) }), 'contrast')).toEqual([])
    const crossing = checkPage({ page: on(['ramp']), styles: site([style('ramp', [{ declarations: { 'background-image': gradient('#000000', '#ffffff'), 'color': hex('#777777') } }])]) })
    expect(failing(crossing)).toEqual(['text'])
    // A gradient stop that is a variable is resolved per mode: fine in light mode, unreadable in dark mode.
    const styles = site([style('modal', [{ declarations: { 'background-image': { kind: 'gradient', angle: 0, stops: [{ color: ref('surface') }, { color: ref('surface') }] }, 'color': hex('#111111') } }])])
    expect(issuesOf(checkPage({ page: on(['modal']), styles }), 'contrast')).toMatchObject([{ mode: 'dark' }])
  })

  it('reads a radial gradient\'s colours, its last one filling the box beyond its ending shape', () => {
    const radial = (stops: { color: ReturnType<typeof hex>, at?: number | ReturnType<typeof px> }[], extra = {}) => ({ kind: 'radial-gradient' as const, ...extra, stops })
    // Dark at the centre and dark at its edge, but with a closest-side circle the corners show the last colour: white.
    const ring = radial([{ color: hex('#000000') }, { color: hex('#000000'), at: 60 }, { color: hex('#ffffff'), at: 100 }], { shape: 'circle', size: 'closest-side' })
    expect(failing(checkPage({ page: on(['ring']), styles: site([style('ring', [{ declarations: { 'background-image': ring, 'color': hex('#ffffff') } }])]) }))).toEqual(['text'])
    // The dot grid: grey dots one pixel wide on see-through, over the page's white; dark text reads on both.
    const dots = radial([{ color: hex('#e5e5e5'), at: px(1) }, { color: hex('#ffffff00'), at: px(1) }], { shape: 'circle' })
    expect(issuesOf(checkPage({ page: on(['dots']), styles: site([style('dots', [{ declarations: { 'background-image': dots, 'color': hex('#171717') } }])]) }), 'contrast')).toEqual([])
    // Grey text that passes on white but not on the dots: each colour counts.
    expect(failing(checkPage({ page: on(['dots']), styles: site([style('dots', [{ declarations: { 'background-image': dots, 'color': hex('#767676') } }])]) }))).toEqual(['text'])
  })

  it('reads every stretch of a repeating gradient, wherever its stops are', () => {
    // Stripes of black and white: the first stretch alone (0 to 10%) would be all black.
    const stripes = { kind: 'gradient' as const, angle: 45, repeating: true, stops: [{ color: hex('#000000'), at: 0 }, { color: hex('#000000'), at: 10 }, { color: hex('#ffffff'), at: 10 }, { color: hex('#ffffff'), at: 20 }] }
    expect(failing(checkPage({ page: on(['stripes']), styles: site([style('stripes', [{ declarations: { 'background-image': stripes, 'color': hex('#ffffff') } }])]) }))).toEqual(['text'])
    // Hard edges show no colour between their stops: navy and blue stripes keep white text readable.
    const hard = { ...stripes, stops: [{ color: hex('#1e3a8a'), at: px(0) }, { color: hex('#1e3a8a'), at: px(8) }, { color: hex('#1d4ed8'), at: px(8) }, { color: hex('#1d4ed8'), at: px(16) }] }
    expect(issuesOf(checkPage({ page: on(['hard']), styles: site([style('hard', [{ declarations: { 'background-image': hard, 'color': hex('#ffffff') } }])]) }), 'contrast')).toEqual([])
  })

  it('reads a see-through gradient over what is below it, and warns about what it can\'t compute', () => {
    const over = checkPage({ page: on(['veil']), styles: site([style('veil', [{ declarations: { 'background-color': hex('#000000'), 'background-image': gradient('#ffffff00', '#ffffff10'), 'color': hex('#ffffff') } }])]) })
    expect(issuesOf(over, 'contrast')).toEqual([])
    // Two see-through gradients of eight colours over one another: too many colours to read, so a warning to check it by
    // hand (decision 0016), never a silent pass.
    const channel = (value: number) => (value % 256).toString(16).padStart(2, '0')
    const busy = (shift: number) => gradient(...Array.from({ length: 8 }, (_, at) => `#${channel(at * 31 + shift)}${channel(at * 67 + shift)}4080`))
    const styles = site([style('a', [{ declarations: { 'background-image': busy(0) } }]), style('b', [{ declarations: { 'background-image': busy(90) } }])])
    const report = checkPage({ page: inMain(el('div', {}, [el('div', {}, [p('Busy', [], 'busy')], { classes: ['b'] })], { classes: ['a'] })), styles })
    expect(issuesOf(report, 'contrast-unresolved')).toMatchObject([{ severity: 'warning', nodeId: 'busy' }])
  })

  it('reads a currentcolor background as the text\'s own colour: 1:1', () => {
    const styles = site([style('x', [{ declarations: { 'color': hex('#777777'), 'background-color': keyword('currentcolor') } }])])
    const report = checkPage({ page: inMain(p('Hidden', ['x'], 'hidden')), styles })
    expect(issuesOf(report, 'contrast')).toMatchObject([{ severity: 'error', nodeId: 'hidden', ratio: 1 }, { mode: 'dark' }])
  })

  it('checks a container query\'s styles only inside a container of its class', () => {
    const styles = site([
      { id: 'grid', name: 'Grid', container: 'inline-size', rules: [] },
      style('faint', [{ container: 'narrow', declarations: { color: hex('#eeeeee') } }])
    ], { containers: [{ id: 'narrow', container: 'grid', maxWidth: 400 }] })
    expect(issuesOf(checkPage({ page: inMain(p('Outside', ['faint'])), styles }), 'contrast')).toEqual([])
    const inside = checkPage({ page: inMain(el('div', {}, [p('Inside', ['faint'], 'inside')], { classes: ['grid'] })), styles })
    expect(issuesOf(inside, 'contrast')).toMatchObject([{ nodeId: 'inside', container: 'narrow' }, { mode: 'dark' }])
  })
})

describe('opacity, filters and blend modes', () => {
  const plain = style('plain', [{ declarations: { 'background-color': hex('#ffffff'), 'color': hex('#000000') } }])
  const faded = (opacity: number) => style('faded', [{ declarations: { opacity: num(opacity) } }])

  it('fades the text and its background by the opacity of the element and every element around it', () => {
    // Black on white with opacity .3 on a parent shows about 2.3:1.
    const report = checkPage({ page: inMain(el('div', {}, [el('div', {}, [p('Muted', [], 'muted')], { classes: ['faded'] })], { classes: ['plain'] })), styles: site([plain, faded(0.3)]) })
    const issues = issuesOf(report, 'contrast')
    expect(issues).toMatchObject([{ severity: 'error', nodeId: 'muted' }, { nodeId: 'muted' }])
    expect(issues[0]!.ratio).toBeGreaterThan(2)
    expect(issues[0]!.ratio).toBeLessThan(2.5)
    // Two elements of .6 around it multiply to .36.
    const nested = site([plain, style('half', [{ declarations: { opacity: num(0.6) } }])])
    const twice = checkPage({ page: inMain(el('div', {}, [el('div', {}, [el('div', {}, [p('Muted', [], 'muted')], { classes: ['half'] })], { classes: ['half'] })], { classes: ['plain'] })), styles: nested })
    expect(failing(twice)).toEqual(['muted'])
    // A light opacity keeps black on white readable.
    expect(failing(checkPage({ page: inMain(el('div', {}, [el('div', {}, [p('Fine')], { classes: ['faded'] })], { classes: ['plain'] })), styles: site([plain, faded(0.9)]) }))).toEqual([])
  })

  it('fades an element\'s own background with its text, as one layer over what is behind it', () => {
    // White on black at .3 over white: both come out light.
    const dim = style('dim', [{ declarations: { 'background-color': hex('#000000'), 'color': hex('#ffffff'), 'opacity': num(0.3) } }])
    expect(failing(checkPage({ page: inMain(el('div', {}, [p('Dim', [], 'dim')], { classes: ['dim'] })), styles: site([dim]) }))).toEqual(['dim'])
    // Black on a white card at .5 over black: the text stays black on mid grey (about 5.3:1), which passes; fading the
    // text and the card one by one would wrongly give about 2.6:1.
    const night = style('night', [{ declarations: { 'background-color': hex('#000000') } }])
    const card = style('card', [{ declarations: { 'background-color': hex('#ffffff'), 'color': hex('#000000'), 'opacity': num(0.5) } }])
    const report = checkPage({ page: inMain(el('div', {}, [el('div', {}, [p('Card')], { classes: ['card'] })], { classes: ['night'] })), styles: site([night, card]) })
    expect(issuesOf(report, 'contrast')).toEqual([])
    expect(issuesOf(report, 'contrast-unresolved')).toEqual([])
  })

  it('checks an opacity set on hover, and skips text faded out completely', () => {
    const hover = style('hover', [{ declarations: { 'background-color': hex('#ffffff'), 'color': hex('#000000') } }, { state: 'hover', declarations: { opacity: num(0.3) } }])
    const report = checkPage({ page: inMain(el('a', { href: '/' }, [txt('Link', 'link')], { classes: ['hover'] })), styles: site([hover]) })
    expect(issuesOf(report, 'contrast')).toMatchObject([{ nodeId: 'link', state: 'hover' }, { nodeId: 'link', state: 'hover' }])
    expect(failing(checkPage({ page: inMain(el('div', {}, [el('div', {}, [p('Gone')], { classes: ['faded'] })], { classes: ['plain'] })), styles: site([plain, faded(0)]) }))).toEqual([])
  })

  it('sends text under a filter or a blend mode to a check by hand', () => {
    const bright = style('bright', [{ declarations: { filter: { kind: 'filter', functions: [{ name: 'brightness', amount: 3 }] } } }])
    const blend = style('blend', [{ declarations: { 'mix-blend-mode': keyword('multiply') } }])
    const backdrop = style('backdrop', [{ declarations: { 'backdrop-filter': { kind: 'filter', functions: [{ name: 'invert', amount: 1 }] } } }])
    const none = style('none', [{ declarations: { 'filter': keyword('none'), 'mix-blend-mode': keyword('normal') } }])
    const report = checkPage({
      page: inMain(el('div', {}, [
        el('div', {}, [p('Bright', [], 'bright')], { classes: ['bright'] }),
        p('Blend', ['blend'], 'blend'),
        el('div', {}, [el('div', {}, [p('Backdrop', [], 'backdrop')])], { classes: ['backdrop'] }),
        p('Plain', ['none'], 'none')
      ], { classes: ['plain'] })),
      styles: site([plain, bright, blend, backdrop, none])
    })
    expect(issuesOf(report, 'contrast')).toEqual([])
    expect(issuesOf(report, 'contrast-unresolved').map(issue => [issue.severity, issue.nodeId])).toEqual([['warning', 'bright'], ['warning', 'blend'], ['warning', 'backdrop']])
    expect(issuesOf(report, 'contrast-unresolved')[0]!.message).toContain('filter')
  })
})

describe('the text of inputs', () => {
  it('checks the text an input button shows, and a filled-in field\'s', () => {
    const styles = site([style('pale', [{ declarations: { color: hex('#eeeeee') } }])])
    const report = checkPage({ page: inMain(el('form', {}, [
      el('input', { type: 'submit' }, undefined, { id: 'submit', classes: ['pale'] }),
      el('label', {}, [txt('Name'), el('input', { name: 'full-name', value: 'Ada' }, undefined, { id: 'field', classes: ['pale'] })]),
      el('input', { type: 'submit', disabled: true }, undefined, { id: 'off', classes: ['pale'] }),
      el('input', { type: 'hidden', name: 'token', value: 'x' }, undefined, { classes: ['pale'] })
    ])), styles })
    expect(failing(report)).toEqual(['submit', 'field'])
    expect(issuesOf(report, 'contrast')[0]!.message).toContain('"Submit"')
  })
})

describe('focus styles that show nothing', () => {
  const hover = { state: 'hover' as const, declarations: { 'text-decoration-line': keyword('underline') } }
  const link = (classes: string[]) => inMain(el('p', {}, [el('a', { href: '/x' }, [txt('Go')], { id: 'link', classes })]))
  const rules = (report: ReturnType<typeof checkPage>) => rulesOf(report).filter(rule => rule.startsWith('focus'))

  it('doesn\'t count a transparent outline, a colour set to the one it has, or one barely different', () => {
    const transparent = site([style('l', [hover, { state: 'focus-visible', declarations: { 'outline-color': keyword('transparent') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: transparent }))).toEqual(['focus-removed', 'focus-style'])
    const same = site([style('l', [{ declarations: { color: hex('#1d4ed8') } }, hover, { state: 'focus-visible', declarations: { color: hex('#1d4ed8') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: same }))).toEqual(['focus-style'])
    const barely = site([style('l', [{ declarations: { color: hex('#1d4ed8') } }, hover, { state: 'focus-visible', declarations: { color: hex('#1f50da') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: barely }))).toEqual(['focus-style'])
    // A colour that differs does count.
    const differs = site([style('l', [{ declarations: { color: hex('#1d4ed8') } }, hover, { state: 'focus-visible', declarations: { color: hex('#7c2d12') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: differs }))).toEqual([])
  })

  it('doesn\'t count a border without a style, or a shadow without colour', () => {
    const border = site([style('l', [hover, { state: 'focus-visible', declarations: { 'border-bottom-color': hex('#000000') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: border }))).toEqual(['focus-style'])
    const shadow = site([style('l', [hover, { state: 'focus-visible', declarations: { 'box-shadow': { kind: 'shadow', layers: [{ x: px(0), y: px(0), spread: px(3), color: hex('#00000000') }] } } }])])
    expect(rules(checkPage({ page: link(['l']), styles: shadow }))).toEqual(['focus-style'])
    const real = site([style('l', [hover, { state: 'focus-visible', declarations: { 'border-bottom-style': keyword('solid'), 'border-bottom-width': px(2), 'border-bottom-color': hex('#000000') } }])])
    expect(rules(checkPage({ page: link(['l']), styles: real }))).toEqual([])
  })

  it('resolves variables per mode: an outline colour transparent in dark mode only, a width that comes to 0', () => {
    const variables: StyleSheet['variables'] = [{
      id: 'c',
      modes: ['light', 'dark'],
      variables: [{ name: 'ring', type: 'color', values: { light: hex('#1d4ed8'), dark: keyword('transparent') } }, { name: 'none', type: 'size', values: { light: px(0) } }]
    }]
    const styles = site([style('l', [hover, { state: 'focus-visible', declarations: { 'outline-style': keyword('solid'), 'outline-color': ref('ring') } }])], { variables })
    const report = checkPage({ page: link(['l']), styles })
    expect(issuesOf(report, 'focus-style')).toMatchObject([{ mode: 'dark' }])
    expect(issuesOf(report, 'focus-style')[0]!.message).toContain('in dark mode')
    const zero = site([style('l', [{ declarations: { 'outline-width': ref('none') } }])], { variables })
    expect(issuesOf(checkPage({ page: link(['l']), styles: zero }), 'focus-removed')).toHaveLength(1)
  })

  it('warns about a hover style on something inside a link when the link shows nothing on focus', () => {
    const title = style('title', [{ state: 'hover', declarations: { color: hex('#1d4ed8') } }])
    const card = (classes: string[]) => inMain(el('a', { href: '/post' }, [el('h2', {}, [txt('Post')], { classes: ['title'] }), el('p', {}, [txt('Summary')])], { id: 'card', classes }))
    const report = checkPage({ page: card([]), styles: site([title]) })
    expect(issuesOf(report, 'focus-style')).toMatchObject([{ severity: 'warning', nodeId: 'card' }])
    expect(issuesOf(report, 'focus-style')[0]!.message).toContain('Something inside this <a>')
    const shown = site([title, style('card', [{ state: 'focus-visible', declarations: { 'outline-style': keyword('solid'), 'outline-width': px(2) } }])])
    expect(rules(checkPage({ page: card(['card']), styles: shown }))).toEqual([])
  })

  it('checks focus at every breakpoint where the hover style holds', () => {
    const styles = site([style('l', [
      { declarations: { color: hex('#111111') } },
      hover,
      { state: 'focus-visible', declarations: { color: hex('#7c2d12') } },
      { breakpoint: 'mobile', state: 'focus-visible', declarations: { color: hex('#111111') } }
    ])])
    expect(issuesOf(checkPage({ page: link(['l']), styles }), 'focus-style')).toMatchObject([{ breakpoint: 'mobile' }])
  })
})

describe('the cost of contrast at the style sheet\'s limits', () => {
  it('checks 45,000 texts with 8 breakpoints, 32 container queries and 2000 classes of 20 rules in seconds, not minutes', () => {
    const breakpoints = Array.from({ length: 8 }, (_, at) => ({ id: `b${at}`, width: 1400 - at * 100 }))
    const containers = Array.from({ length: 32 }, (_, at) => ({ id: `q${at}`, container: 'c0', minWidth: 100 + at }))
    const states = [undefined, 'hover', 'focus', 'focus-visible', 'active', 'disabled'] as const
    const classes: StyleClass[] = Array.from({ length: 2000 }, (_, at) => ({
      id: `c${at}`,
      name: `c${at}`,
      ...(at === 0 ? { container: 'inline-size' as const } : {}),
      rules: Array.from({ length: 20 }, (_, rule) => {
        const state = states[Math.floor(rule / 9) % 6]
        return { ...(rule % 9 ? { breakpoint: `b${(rule % 9) - 1}` } : {}), ...(state ? { state } : {}), declarations: { color: hex('#111111') } }
      })
    }))
    const styles: StyleSheet = { version: 1, base: 'desktop-first', breakpoints, containers, variables: [], classes }
    const leaf = Array.from({ length: 50 }, (_, at) => el('span', {}, Array.from({ length: 18 }, () => txt('x')), { id: `s${at}`, classes: ['c1'] }))
    const page = [el('main', {}, [el('h1', {}, [txt('Title')]), ...Array.from({ length: 50 }, () => use('leaf'))], { classes: ['c0'] })]
    const started = performance.now()
    const report = checkPage({ page, components: { leaf: { nodes: leaf } }, styles })
    const took = performance.now() - started
    expect(report).toEqual({ errors: [], warnings: [] })
    // This took 13 to 24 seconds before texts shared their element's result and rules were indexed by class.
    expect(took).toBeLessThan(4000)
  })
})

describe('focus styles that only look like a change', () => {
  const hover = { state: 'hover' as const, declarations: { color: hex('#1e40af') } }
  const link = (classes: string[]) => inMain(el('p', {}, [el('a', { href: '/x' }, [txt('Go')], { id: 'link', classes })]))
  const focusRules = (declarations: Declarations) => rulesOf(checkPage({ page: link(['l']), styles: site([style('l', [{ declarations: { 'color': hex('#111111'), 'background-color': hex('#ffffff') } }, hover, { state: 'focus-visible', declarations }])]) })).filter(rule => rule.startsWith('focus'))
  const gradient = (...colors: string[]) => ({ kind: 'gradient' as const, angle: 90, stops: colors.map(color => ({ color: hex(color) })) })
  const placed = (...stops: [string, number | undefined][]) => ({ kind: 'gradient' as const, angle: 90, stops: stops.map(([color, at]) => ({ color: hex(color), ...(at === undefined ? {} : { at }) })) })

  // Focus styles that show nothing: the link stays with a hover style and no focus style that shows.
  it.each<[string, Declarations]>([
    ['a see-through gradient', { 'background-image': gradient('#ff000000', '#0000ff00') }],
    ['a gradient of the colour already behind', { 'background-image': gradient('#ffffff', '#ffffff') }],
    ['a gradient of colours too near the one behind to see', { 'background-image': gradient('#fefefe', '#ffffff') }],
    ['a gradient whose last stop has no width', { 'background-image': placed(['#ffffff', 0], ['#ffffff', 100], ['#ff0000', 100]) }],
    ['a gradient whose first stop has no width', { 'background-image': placed(['#ff0000', 0], ['#ffffff', 0], ['#ffffff', 100]) }],
    ['a gradient with a stop placed before an earlier one', { 'background-image': placed(['#ffffff', 0], ['#ffffff', 100], ['#ff0000', 40]) }],
    ['text-decoration-style: solid, the default', { 'text-decoration-style': keyword('solid') }],
    ['text-decoration-thickness: auto, the default', { 'text-decoration-thickness': keyword('auto') }],
    ['text-decoration-line: underline, a link\'s own', { 'text-decoration-line': keyword('underline') }],
    ['a link\'s own underline written with its keys in another order', { 'text-decoration-line': { value: 'underline', kind: 'keyword' } as never }]
  ])('doesn\'t count %s', (_, declarations) => {
    expect(focusRules(declarations)).toEqual(['focus-style'])
  })

  it.each<[string, Declarations]>([
    ['a gradient that shows a colour that wasn\'t there', { 'background-image': gradient('#ffffff', '#dbeafe') }],
    ['another text-decoration-style', { 'text-decoration-style': keyword('wavy') }],
    ['another text-decoration-thickness', { 'text-decoration-thickness': px(3) }],
    ['an outline', { 'outline-style': keyword('solid'), 'outline-width': px(2) }],
    ['another colour', { color: hex('#7c2d12') }]
  ])('counts %s', (_, declarations) => {
    expect(focusRules(declarations)).toEqual([])
  })
})

describe('the cost of focus and gradients at the limits', () => {
  it('checks 480 nested focusable elements, with hover and focus styles, 8 breakpoints and 32 container queries, quickly', () => {
    const breakpoints = Array.from({ length: 8 }, (_, at) => ({ id: `b${at}`, width: 1400 - at * 100 }))
    const containers = Array.from({ length: 32 }, (_, at) => ({ id: `q${at}`, container: 'grid', minWidth: 100 + at }))
    const styles: StyleSheet = {
      version: 1,
      base: 'desktop-first',
      breakpoints,
      containers,
      variables: [],
      classes: [
        { id: 'grid', name: 'Grid', container: 'inline-size', rules: [] },
        style('f', [
          { declarations: { 'color': hex('#111111'), 'background-color': hex('#ffffff') } },
          { state: 'hover', declarations: { 'background-color': hex('#eeeeee') } },
          { state: 'focus-visible', declarations: { 'outline-style': keyword('solid'), 'outline-width': px(2) } }
        ])
      ]
    }
    const chain = (inner: TreeNode) => {
      let node = inner
      for (let at = 0; at < 48; at++) node = el('div', { tabindex: 0 }, [node], { classes: ['f'] })
      return node
    }
    const components: Record<string, { nodes: TreeNode[] }> = { c9: { nodes: [chain(el('span', {}, [txt('Deep')]))] } }
    for (let level = 8; level >= 0; level--) components[`c${level}`] = { nodes: [chain(use(`c${level + 1}`))] }
    const page = [el('main', {}, [el('h1', {}, [txt('Title')]), use('c0')], { classes: ['grid'] })]
    const started = performance.now()
    const report = checkPage({ page, components, styles })
    const took = performance.now() - started
    expect(report).toEqual({ errors: [], warnings: [] })
    // This took about 20 seconds while every focus variant recomputed everything above its element.
    expect(took).toBeLessThan(5000)
  })

  it('warns about see-through gradients over see-through gradients without compositing them all', () => {
    const breakpoints = Array.from({ length: 8 }, (_, at) => ({ id: `b${at}`, width: 1400 - at * 100 }))
    const channel = (value: number) => (value % 256).toString(16).padStart(2, '0')
    const busy = (shift: number) => ({ kind: 'gradient' as const, angle: 0, stops: Array.from({ length: 8 }, (_, at) => ({ color: hex(`#${channel(at * 31 + shift)}${channel(at * 67 + shift)}4080`) })) })
    const styles: StyleSheet = { ...site([style('a', [{ declarations: { 'background-image': busy(0) } }]), style('b', [{ declarations: { 'background-image': busy(90) } }])]), breakpoints }
    const row = { nodes: Array.from({ length: 500 }, () => el('p', {}, [txt('Busy')], { classes: ['b'] })) }
    const page = [el('main', {}, [el('h1', {}, [txt('Title')]), ...Array.from({ length: 10 }, () => use('row'))], { classes: ['a'] })]
    const started = performance.now()
    const report = checkPage({ page, components: { row }, styles })
    const took = performance.now() - started
    expect(report.warnings.map(issue => issue.rule)).toContain('contrast-unresolved')
    // 57 colours composited over 57 for each of 5000 texts and 9 conditions took over 30 seconds before the work was
    // bounded first.
    expect(took).toBeLessThan(5000)
  })
})
