import { describe, expect, it } from 'vitest'
import { checkAccessibility } from '../src/check.ts'
import { canPublish, type AccessibilityReport } from '../src/model.ts'
import { RULE_IDS, RULES } from '../src/rules.ts'
import { all, checkPage, el, embed, inMain, issuesOf, txt, use } from './testing/helpers.ts'

/*
 * The report: errors block publishing and warnings don't; each issue once, with how often it occurs; in document
 * order; at most `maxIssues` of each.
 */

describe('the report', () => {
  it('gives { errors, warnings }, and only errors block publishing', () => {
    const clean = checkPage(inMain(el('p', {}, [txt('Hello')])))
    expect(clean).toEqual({ errors: [], warnings: [] })
    expect(canPublish(clean)).toBe(true)

    const warned = checkPage(inMain(embed('<p>Raw</p>')))
    expect(warned.errors).toEqual([])
    expect(warned.warnings.map(issue => issue.rule)).toEqual(['embed-unchecked'])
    expect(canPublish(warned)).toBe(true)

    const failed = checkPage(inMain(el('img', { src: '/media/a.jpg' })))
    expect(failed.errors.map(issue => issue.rule)).toEqual(['image-alt'])
    expect(canPublish(failed)).toBe(false)
  })

  it('gives every issue its rule\'s severity, and every rule a title', () => {
    const report = checkPage([el('h2', {}, []), el('img', { src: '/media/a.jpg' }), embed('<p>x</p>')])
    for (const issue of all(report)) expect(issue.severity).toBe(RULES[issue.rule].severity)
    expect(report.errors.every(issue => issue.severity === 'error')).toBe(true)
    expect(report.warnings.every(issue => issue.severity === 'warning')).toBe(true)
    for (const rule of RULE_IDS) expect(RULES[rule].title.length).toBeGreaterThan(10)
  })

  it('blocks only WCAG failures and what it can\'t read: the client\'s other choices are warnings (decision 0016)', () => {
    const errors = RULE_IDS.filter(rule => RULES[rule].severity === 'error')
    expect(errors).toEqual([
      // It fails closed on what it can't read.
      'input', 'too-large', 'component-missing', 'component-cycle', 'component-variant', 'internal', 'truncated',
      // WCAG 2.1 AA failures.
      'heading-empty', 'image-alt', 'link-name', 'link-empty', 'button-name', 'button-empty', 'form-label',
      'aria-hidden-focus', 'control-keyboard', 'duplicate-id', 'id-reference', 'contrast', 'focus-removed'
    ])
    // Stricter than WCAG: shown, never blocking.
    for (const rule of ['heading-one', 'heading-order', 'nav-label', 'main-one', 'nesting', 'summary-first', 'legend-first', 'caption-first', 'contrast-unresolved', 'contrast-unknown', 'focus-style'] as const) {
      expect(RULES[rule].severity, rule).toBe('warning')
    }
    // Two h1s, a skipped level and two unlabelled navs publish, with warnings.
    const nav = (href: string) => el('nav', {}, [el('a', { href }, [txt('Home')])])
    const questionable = checkPage([el('main', {}, [el('h1', {}, [txt('A')]), el('h1', {}, [txt('B')]), el('h3', {}, [txt('C')]), nav('/'), nav('/x')])])
    expect(questionable.errors).toEqual([])
    expect(questionable.warnings.map(issue => issue.rule)).toEqual(expect.arrayContaining(['heading-one', 'heading-order', 'nav-label']))
    expect(canPublish(questionable)).toBe(true)
  })

  it('lists an issue in a component used three times once, with its occurrences and the first instance', () => {
    const report = checkPage({
      page: inMain(use('avatar', {}, 'a1'), use('avatar', {}, 'a2'), use('avatar', {}, 'a3')),
      components: { avatar: { nodes: [el('img', { src: '/media/face.jpg' }, undefined, { id: 'face' })] } }
    })
    expect(issuesOf(report, 'image-alt')).toMatchObject([{ nodeId: 'face', occurrences: 3, instances: [{ nodeId: 'a1' }] }])
  })

  it('lists issues in document order', () => {
    const report = checkPage(inMain(el('img', { src: '/media/1.jpg' }, undefined, { id: 'first' }), el('p', {}, [el('a', { href: '/' }, [], { id: 'second' })]), el('img', { src: '/media/2.jpg' }, undefined, { id: 'third' })))
    expect(report.errors.map(issue => issue.nodeId)).toEqual(['first', 'second', 'third'])
  })

  it('lists at most maxIssues of each, and still blocks publishing past them', () => {
    const images = Array.from({ length: 12 }, (_, index) => el('img', { src: `/media/${index}.jpg` }))
    const report = checkPage({ page: inMain(...images), limits: { maxIssues: 5 } })
    expect(report.errors).toHaveLength(6)
    expect(report.errors[5]).toMatchObject({ rule: 'truncated', severity: 'error' })
    expect(report.errors[5]!.message).toContain('7 more errors')
    expect(canPublish(report)).toBe(false)
    // Warnings past the cap end with a warning: leaving some out never blocks.
    const warned = checkPage({ page: inMain(...Array.from({ length: 8 }, () => embed('<p>x</p>'))), limits: { maxIssues: 3 } })
    expect(warned.errors).toEqual([])
    expect(warned.warnings.at(-1)).toMatchObject({ rule: 'truncated', severity: 'warning' })
  })

  it('quotes an editor\'s text on one line and cut short, as plain text', () => {
    const long = `Alt\ntext ${'x'.repeat(200)}.jpg`
    const report = checkPage(inMain(el('img', { src: '/media/a.jpg', alt: long })))
    const [issue] = issuesOf(report, 'image-alt-text')
    expect(issue!.message).not.toContain('\n')
    expect(issue!.message.length).toBeLessThan(200)
  })
})

/** The input errors of a report, for the tests below. */
const inputErrors = (report: AccessibilityReport) => report.errors.map(issue => issue.rule)

describe('failing closed', () => {
  const page = (tree: unknown) => checkAccessibility({ page: { id: 'page-1', tree: tree as never } })

  it('refuses what isn\'t a tree, instead of passing it unchecked', () => {
    for (const tree of [null, 'nodes', [], {}, { version: 2 }, { version: 2, nodes: [{ id: 'x', type: 'script' }] }, { version: 99, nodes: [] }]) {
      const report = page(tree)
      expect(inputErrors(report), JSON.stringify(tree)).toEqual(['input'])
      expect(canPublish(report)).toBe(false)
    }
    expect(inputErrors(checkAccessibility(undefined as never))).toEqual(['input'])
    expect(inputErrors(checkAccessibility({ page: { id: '../x', tree: { version: 2, nodes: [] } } }))).toEqual(['input'])
  })

  it('refuses a tree that never passed validateTree: a tag or an attribute off the allow-lists', () => {
    const script = page({ version: 2, nodes: [{ id: 's', type: 'element', tag: 'script', children: [] }] })
    expect(script.errors).toMatchObject([{ rule: 'input', nodeId: 's' }])
    const handler = page({ version: 2, nodes: [{ id: 'b', type: 'element', tag: 'button', attributes: { onclick: { kind: 'literal', value: 'steal()' } }, children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: 'Go' } } }] }] })
    expect(handler.errors.map(issue => issue.rule)).toContain('input')
    expect(canPublish(handler)).toBe(false)
  })

  it('refuses a tree holding __proto__, a tree too deep or too large, and a getter that throws', () => {
    expect(inputErrors(page(JSON.parse('{"version":2,"nodes":[],"__proto__":{"polluted":true}}')))).toEqual(['input'])
    let deep: unknown = { id: 'leaf', type: 'text', value: { kind: 'literal', value: { en: 'x' } } }
    for (let level = 0; level < 5000; level++) deep = { id: `d${level}`, type: 'element', tag: 'div', children: [deep] }
    expect(inputErrors(page({ version: 2, nodes: [deep] }))).toEqual(['input'])
    const trap = {
      version: 2,
      get nodes(): never {
        throw new Error('trap')
      }
    }
    expect(inputErrors(page(trap))).toEqual(['input'])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('reads a tree of an earlier schema version through its migration', () => {
    const v1 = { version: 1, nodes: [{ id: 'm', type: 'element', tag: 'main', children: [{ id: 'i', type: 'element', tag: 'img', attributes: { src: { kind: 'literal', value: '/media/a.jpg' } } }] }] }
    expect(page(v1).errors.map(issue => issue.rule)).toEqual(['image-alt'])
  })

  it('refuses styles that don\'t validate, and languages that aren\'t codes', () => {
    const tree = { version: 2, nodes: [] }
    const styles = checkAccessibility({ page: { id: 'page-1', tree: tree as never }, styles: { version: 1, base: 'desktop-first', breakpoints: [], variables: [], classes: [{ id: 'x', name: 'X', rules: [{ declarations: { color: { kind: 'keyword', value: 'red;}body{display:none' } } }] }] } as never })
    expect(inputErrors(styles)).toEqual(['input'])
    expect(styles.errors[0]!.message).toContain('styles don\'t validate')
    expect(inputErrors(checkAccessibility({ page: { id: 'page-1', tree: tree as never }, languages: { default: '<script>' } }))).toEqual(['input'])
  })

  it('refuses an instance of a component the library doesn\'t have, also without a library', () => {
    const tree = { version: 2, nodes: [{ id: 'c', type: 'component', component: 'card' }] }
    expect(inputErrors(page(tree))).toEqual(['component-missing'])
    expect(inputErrors(checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: {} }))).toEqual(['component-missing'])
    // A library's inherited keys are never read.
    const inherited = Object.create({ card: { tree: { version: 2, nodes: [] } } }) as Record<string, never>
    expect(inputErrors(checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: inherited }))).toEqual(['component-missing'])
    // A lookup that gives something that isn't an entry.
    expect(inputErrors(checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: () => 'card' as never }))).toEqual(['component-missing'])
  })

  it('refuses a component whose tree can\'t be read', () => {
    const tree = { version: 2, nodes: [{ id: 'c', type: 'component', component: 'card' }] }
    const report = checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: { card: { tree: { version: 2, nodes: [{ id: 'x', type: 'element', tag: 'script' }] } as never } } })
    expect(report.errors).toMatchObject([{ rule: 'input', component: 'card' }])
  })

  it('refuses a component that contains itself, directly or through another', () => {
    const self = { version: 2 as const, nodes: [{ id: 'again', type: 'component' as const, component: 'loop' }] }
    const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: [{ id: 'c', type: 'component', component: 'loop' }] } }, components: { loop: { tree: self } } })
    expect(report.errors.map(issue => issue.rule)).toEqual(['component-cycle'])
    const a = { version: 2 as const, nodes: [{ id: 'to-b', type: 'component' as const, component: 'b' }] }
    const b = { version: 2 as const, nodes: [{ id: 'to-a', type: 'component' as const, component: 'a' }] }
    const twoStep = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: [{ id: 'c', type: 'component', component: 'a' }] } }, components: { a: { tree: a }, b: { tree: b } } })
    expect(twoStep.errors).toMatchObject([{ rule: 'component-cycle', message: expect.stringContaining('a → b → a') }])
  })

  it('refuses, quickly, a library built to multiply (ten instances of a component holding ten of another…)', () => {
    const components: Record<string, { tree: { version: 2, nodes: unknown[] } }> = {}
    for (let level = 0; level < 7; level++) {
      const inner = level === 6
        ? [{ id: 'leaf', type: 'text', value: { kind: 'literal', value: { en: 'x' } } }]
        : Array.from({ length: 10 }, (_, index) => ({ id: `i${index}`, type: 'component', component: `l${level + 1}` }))
      components[`l${level}`] = { tree: { version: 2, nodes: inner } }
    }
    const started = performance.now()
    const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: [{ id: 'c', type: 'component', component: 'l0' }] } }, components: components as never })
    expect(report.errors.map(issue => issue.rule)).toEqual(['too-large'])
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('refuses components nested deeper than the limit', () => {
    const components: Record<string, { tree: { version: 2, nodes: unknown[] } }> = {}
    for (let level = 0; level < 20; level++) components[`c${level}`] = { tree: { version: 2, nodes: level === 19 ? [] : [{ id: 'n', type: 'component', component: `c${level + 1}` }] } }
    const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: [{ id: 'top', type: 'component', component: 'c0' }] } }, components: components as never })
    expect(report.errors.map(issue => issue.rule)).toEqual(['too-large'])
  })

  it('checks a page with 900 component instances, styles and two modes in well under the limit', () => {
    const section = (index: number) => ({
      id: `s${index}`,
      type: 'component',
      component: 'teaser',
      props: { title: { kind: 'literal', value: { en: `Teaser ${index}` } } },
      classes: ['card']
    })
    const page = { version: 2 as const, nodes: [{ id: 'main', type: 'element' as const, tag: 'main', children: [{ id: 'h1', type: 'element' as const, tag: 'h1', children: [{ id: 't', type: 'text' as const, value: { kind: 'literal' as const, value: { en: 'Title' } } }] }, ...Array.from({ length: 900 }, (_, index) => section(index))] }] }
    const teaser = { version: 2 as const, nodes: [{ id: 'root', type: 'element', tag: 'article', children: [
      { id: 'h', type: 'element', tag: 'h2', children: [{ id: 'ht', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'props', keys: ['title'] } } }] },
      { id: 'p', type: 'element', tag: 'p', children: [{ id: 'pt', type: 'text', value: { kind: 'literal', value: { en: 'Body' } } }] },
      { id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'literal', value: '/more' } }, classes: ['link'], children: [{ id: 'at', type: 'text', value: { kind: 'literal', value: { en: 'More' } } }] }
    ] }] }
    const styles = {
      version: 1 as const,
      base: 'desktop-first' as const,
      breakpoints: [{ id: 'tablet', width: 991 }, { id: 'mobile', width: 767 }],
      variables: [{ id: 'colors', modes: ['light', 'dark'] as ('light' | 'dark')[], variables: [{ name: 'ink', type: 'color' as const, values: { light: { kind: 'color' as const, hex: '#111111' }, dark: { kind: 'color' as const, hex: '#eeeeee' } } }, { name: 'paper', type: 'color' as const, values: { light: { kind: 'color' as const, hex: '#ffffff' }, dark: { kind: 'color' as const, hex: '#111111' } } }] }],
      classes: [
        { id: 'card', name: 'Card', rules: [{ declarations: { 'background-color': { kind: 'var' as const, name: 'paper' }, 'color': { kind: 'var' as const, name: 'ink' } } }, { state: 'hover' as const, declarations: { 'background-color': { kind: 'var' as const, name: 'paper' } } }] },
        { id: 'link', name: 'Link', rules: [{ state: 'hover' as const, declarations: { 'text-decoration-line': { kind: 'keyword' as const, value: 'underline' } } }, { state: 'focus-visible' as const, declarations: { 'outline-style': { kind: 'keyword' as const, value: 'solid' } } }] }
      ]
    }
    const started = performance.now()
    const report = checkAccessibility({ page: { id: 'page-1', tree: page as never }, components: { teaser: { tree: teaser as never } }, styles: styles as never })
    const took = performance.now() - started
    expect(report).toEqual({ errors: [], warnings: [] })
    expect(took).toBeLessThan(3000)
  })

  it('turns an exception inside the check into an error, never an empty report', () => {
    const tree = { version: 2, nodes: [{ id: 'c', type: 'component', component: 'card' }] }
    const report = checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: () => {
      throw new Error('the library is down')
    } })
    expect(report.errors).toMatchObject([{ rule: 'internal', message: expect.stringContaining('the library is down') }])
    expect(canPublish(report)).toBe(false)
  })
})

describe('bounded work', () => {
  const literal = <T>(value: T) => ({ kind: 'literal' as const, value })
  const text = (id: string) => ({ id, type: 'text', value: literal({ en: 'x' }) })
  const instance = (id: string, component: string) => ({ id, type: 'component' as const, component })
  /** A library where c0 is `leaf` and each cN holds `width` instances of c(N-1). */
  function multiplying(leaf: unknown[], width: number, depth: number) {
    const components: Record<string, { tree: { version: 2, nodes: unknown[] } }> = { c0: { tree: { version: 2, nodes: leaf } } }
    for (let level = 1; level <= depth; level++) components[`c${level}`] = { tree: { version: 2, nodes: Array.from({ length: width }, (_, index) => instance(`i${index}`, `c${level - 1}`)) } }
    return components
  }

  it('refuses, quickly, a library that multiplies components rendering nothing (an empty tree, an If known to be false)', () => {
    const leaves = {
      'an empty tree': [],
      'an If that is false': [{ id: 'never', type: 'if', condition: literal(false), then: [text('t')] }],
      'an If that is true with nothing in it': [{ id: 'empty', type: 'if', condition: literal(true), then: [] }],
      'an empty slot': [{ id: 's', type: 'slot', name: 'body' }]
    }
    for (const [what, leaf] of Object.entries(leaves)) {
      const started = performance.now()
      // 30^5: 24 million instances if nothing stopped it.
      const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: [instance('top', 'c5')] } }, components: multiplying(leaf, 30, 5) as never })
      expect(report.errors.map(issue => issue.rule), what).toEqual(['too-large'])
      expect(performance.now() - started, what).toBeLessThan(2000)
    }
  })

  it('resolves twenty thousand references to one id in linear time, in three languages', () => {
    // A button that names itself by its own id, used 20,000 times (well under the node limit).
    const button = { id: 'btn', type: 'element', tag: 'button', attributes: { 'type': literal('button'), 'id': literal('x'), 'aria-labelledby': literal('x') }, children: [text('label')] }
    const components = {
      button: { tree: { version: 2, nodes: [button] } },
      row: { tree: { version: 2, nodes: Array.from({ length: 1000 }, (_, index) => instance(`b${index}`, 'button')) } }
    }
    const started = performance.now()
    const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: Array.from({ length: 20 }, (_, index) => instance(`r${index}`, 'row')) } }, components: components as never, languages: { default: 'en', others: ['nl', 'de'] } })
    expect(performance.now() - started).toBeLessThan(3000)
    expect(report.errors.map(issue => issue.rule)).toEqual(['duplicate-id'])
    expect(report.errors[0]!.occurrences).toBe(19_999)
  })

  it('reads fifteen thousand labels pointing at one id in linear time', () => {
    const field = [
      { id: 'label', type: 'element', tag: 'label', attributes: { for: literal('email') }, children: [text('label-text')] },
      { id: 'input', type: 'element', tag: 'input', attributes: { id: literal('email'), name: literal('email') } }
    ]
    const components = {
      field: { tree: { version: 2, nodes: field } },
      form: { tree: { version: 2, nodes: Array.from({ length: 1000 }, (_, index) => instance(`f${index}`, 'field')) } }
    }
    const started = performance.now()
    const report = checkAccessibility({ page: { id: 'page-1', tree: { version: 2, nodes: Array.from({ length: 15 }, (_, index) => instance(`r${index}`, 'form')) } }, components: components as never })
    expect(performance.now() - started).toBeLessThan(3000)
    expect(report.errors.map(issue => issue.rule)).toEqual(['duplicate-id'])
  })
})

describe('failing closed on the rest of the input', () => {
  const page = { id: 'page-1', tree: { version: 2 as const, nodes: [] } }
  const styles = {
    version: 1 as const,
    base: 'desktop-first' as const,
    breakpoints: [],
    variables: [{ id: 'colors', modes: ['light' as const, 'dark' as const], variables: [{ name: 'paper', type: 'color' as const, values: { light: { kind: 'color' as const, hex: '#ffffff' }, dark: { kind: 'color' as const, hex: '#111111' } } }, { name: 'gap', type: 'size' as const, values: { light: { kind: 'length' as const, value: 4, unit: 'px' as const } } }] }],
    classes: []
  }

  it('refuses page colours that aren\'t colours at all', () => {
    for (const colors of [{ text: { kind: 'keyword', value: 'currentcolor' } }, { text: 42 }, 'black']) {
      const report = checkAccessibility({ page, styles, colors: colors as never })
      expect(report.errors.map(issue => issue.rule), JSON.stringify(colors)).toEqual(['input'])
    }
    expect(checkAccessibility({ page, styles, colors: { text: '#111111', background: { kind: 'var', name: 'paper' } } }).errors).toEqual([])
  })

  it('warns about page colours it can\'t resolve in every mode, and the text on them, and still publishes (decision 0016)', () => {
    const text = { version: 2 as const, nodes: [{ id: 'main', type: 'element' as const, tag: 'main', children: [{ id: 'h1', type: 'element' as const, tag: 'h1', children: [{ id: 't', type: 'text' as const, value: { kind: 'literal' as const, value: { en: 'Title' } } }] }] }] }
    for (const colors of [{ text: 'red' }, { background: { kind: 'var', name: 'missing' } }, { background: { kind: 'var', name: 'gap' } }]) {
      const report = checkAccessibility({ page: { id: 'page-1', tree: text }, styles, colors: colors as never })
      expect(report.errors, JSON.stringify(colors)).toEqual([])
      expect(canPublish(report)).toBe(true)
      expect(report.warnings.filter(issue => issue.rule === 'contrast-unresolved'), JSON.stringify(colors)).toMatchObject([{ severity: 'warning' }, { severity: 'warning', nodeId: 't' }])
    }
    // Without styles, a variable can't resolve either.
    const bare = checkAccessibility({ page, colors: { background: { kind: 'var', name: 'paper' } } })
    expect(bare.errors).toEqual([])
    expect(bare.warnings.map(issue => issue.rule)).toContain('contrast-unresolved')
  })

  it('refuses an instance of a component variant the library doesn\'t describe', () => {
    const tree = { version: 2 as const, nodes: [{ id: 'c', type: 'component' as const, component: 'card', variant: 'wide' }] }
    const report = checkAccessibility({ page: { id: 'page-1', tree }, components: { card: { tree: { version: 2, nodes: [] } } } })
    expect(report.errors).toMatchObject([{ rule: 'component-variant', nodeId: 'c' }])
    expect(canPublish(report)).toBe(false)
  })

  it('checks a variant as it renders: its property defaults, the instance\'s or the component\'s default one (C5)', () => {
    // A heading of the title, which the variant `bare` empties.
    const card = {
      tree: { version: 2 as const, nodes: [{ id: 'h', type: 'element' as const, tag: 'h2', children: [{ id: 't', type: 'text' as const, value: { kind: 'binding' as const, expression: { type: 'path', root: 'props', keys: ['title'] } } }] }] },
      defaults: { title: { en: 'Rope' } },
      variants: { bare: { props: { title: { en: '' } } }, wide: { classes: ['wide'] } }
    }
    const instance = (extra: Record<string, unknown> = {}) => ({ version: 2 as const, nodes: [{ id: 'c', type: 'component' as const, component: 'card', ...extra }] })
    const rules = (tree: unknown, entry: Record<string, unknown> = card) => checkAccessibility({ page: { id: 'page-1', tree: tree as never }, components: { card: entry as never }, languages: { default: 'en' } }).errors.map(issue => issue.rule)
    expect(rules(instance({ variant: 'wide' }))).not.toContain('heading-empty')
    expect(rules(instance({ variant: 'bare' }))).toContain('heading-empty')
    expect(rules(instance(), { ...card, defaultVariant: 'bare' })).toContain('heading-empty')
  })

  // Decision 0013: the website's pages hold blocks, code components whose variants their frontend renders.
  it('leaves a code component\'s variant to its frontend: unchecked like the component, never refused', () => {
    const tree = { version: 2 as const, nodes: [{ id: 'hero', type: 'component' as const, component: 'hero', variant: 'centered' }] }
    const report = checkAccessibility({ page: { id: 'page-1', tree }, components: { hero: { code: true } } })
    expect(report.errors).toEqual([])
    expect(report.warnings.filter(issue => issue.nodeId === 'hero')).toMatchObject([{ rule: 'code-component-unchecked' }])
  })
})
