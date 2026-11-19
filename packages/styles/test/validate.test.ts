import { describe, expect, it } from 'vitest'
import { compileStyles } from '../src/compile.ts'
import { MAX_JSON_DEPTH } from '../src/limits.ts'
import { siteStyles, withDeclarations } from './testing/helpers.ts'
import { MAX_ISSUES, sitePathProblem, validateStyles, type StyleIssueCode } from '../src/validate.ts'
import { hex, keyword, num, px, ref, rem } from '../src/values.ts'

/** The issue codes `input` is refused with. */
function codes(input: unknown): StyleIssueCode[] {
  const result = validateStyles(input)
  return result.ok ? [] : result.issues.map(issue => issue.code)
}

const refusedWith = (input: unknown, code: StyleIssueCode) => expect(codes(input), JSON.stringify(input).slice(0, 200)).toContain(code)

describe('validateStyles: shape and size', () => {
  it('accepts the sample site and gives it back', () => {
    const result = validateStyles(siteStyles())
    expect(result.ok).toBe(true)
  })

  it('refuses another version, a missing part and keys it does not know', () => {
    expect(codes({ ...siteStyles(), version: 2 })).toEqual(['version'])
    const { classes: _classes, ...withoutClasses } = siteStyles()
    refusedWith(withoutClasses, 'structure')
    refusedWith({ ...siteStyles(), selectors: ['body'] }, 'structure')
    const styles = siteStyles()
    ;(styles.classes[0]!.rules[0] as unknown as Record<string, unknown>).selector = 'body > *'
    refusedWith(styles, 'structure')
  })

  it('refuses __proto__ anywhere, before reading anything', () => {
    const input = JSON.parse('{"version":1,"base":"desktop-first","breakpoints":[],"variables":[],"classes":[{"id":"a","name":"A","rules":[{"declarations":{"__proto__":{"kind":"keyword","value":"block"}}}]}]}')
    expect(codes(input)).toEqual(['structure'])
  })

  it('refuses input that is too deep or too large, without overflowing the stack', () => {
    let deep: unknown = {}
    for (let level = 0; level < 100_000; level++) deep = { a: deep }
    expect(codes(deep)).toEqual(['too-large'])
    const nested: Record<string, unknown> = {}
    let at = nested
    for (let level = 0; level <= MAX_JSON_DEPTH; level++) at = (at.x = {}) as Record<string, unknown>
    expect(codes(nested)).toEqual(['too-large'])
    expect(codes(Array.from({ length: 500_000 }, () => 1))).toEqual(['too-large'])
  })

  it('lists at most MAX_ISSUES issues, and repeats only the start of a long key', () => {
    const styles = siteStyles()
    for (let index = 0; index < 50; index++) {
      styles.classes.push({ id: `bad${index}`, name: 'Bad', rules: Array.from({ length: 10 }, (_, rule) => ({ breakpoint: `nope${rule}`, declarations: { color: keyword('red') } })) })
    }
    const result = validateStyles(styles)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.issues).toHaveLength(MAX_ISSUES + 1)
    expect(result.issues.at(-1)).toMatchObject({ code: 'too-large', path: '', message: expect.stringMatching(/^\d+ more issues were left out/) })
    const long = 'x'.repeat(100_000)
    const unknown = validateStyles({ ...siteStyles(), [long]: 1 })
    expect(JSON.stringify(unknown).length).toBeLessThan(1000)
    const property = validateStyles(withDeclarations({ [long]: px(1) }))
    expect(JSON.stringify(property).length).toBeLessThan(1000)
    const local = siteStyles()
    local.local = { [long]: { [long]: { rules: [] } } }
    expect(JSON.stringify(validateStyles(local)).length).toBeLessThan(1000)
  })

  it('refuses more than the limits allow', () => {
    const styles = siteStyles()
    styles.breakpoints = Array.from({ length: 9 }, (_, index) => ({ id: `b${index}`, width: 100 + index }))
    refusedWith(styles, 'too-large')
    refusedWith(withDeclarations(Object.fromEntries(Array.from({ length: 97 }, (_, index) => [`x${index}`, px(1)]))), 'too-large')
  })
})

describe('validateStyles: names', () => {
  it('refuses ids that are not names, and the members of Object.prototype', () => {
    for (const id of ['', 'a b', 'a.b', 'a{', 'a"', 'é', 'constructor', '__proto__', 'toString', 'prototype', 'x'.repeat(65)]) {
      const styles = siteStyles()
      styles.classes[0]!.id = id
      refusedWith(styles, 'name')
    }
    for (const name of ['Brand', '1x', '-x', 'a_b', 'a;b', 'constructor', 'a)']) {
      const styles = siteStyles()
      styles.variables[0]!.variables[0]!.name = name
      refusedWith(styles, 'name')
    }
    const local = siteStyles()
    local.local = { 'page-1': { 'constructor': { rules: [] }, 'a b': { rules: [] } }, 'toString': {}, 'a.b': {} }
    expect(codes(local).filter(code => code === 'name')).toHaveLength(4)
  })

  it('keeps SHADE\'s own prefixes: no class or variable can restyle the consent banner, the blocks or the editor', () => {
    for (const id of ['shade-consent', 'shade-consent__button--primary', 'shade-hero', 'Shade-Consent', 'SHADE-x', 'site-footer', 'site-header']) {
      const styles = siteStyles()
      styles.classes.push({ id, name: 'Hide', rules: [{ declarations: { display: keyword('none') } }] })
      refusedWith(styles, 'name')
      expect(compileStyles(styles).ok, id).toBe(false)
    }
    const variable = siteStyles()
    variable.variables[0]!.variables.push({ name: 'shade-consent-bg', type: 'color', values: { light: hex('#000') } })
    refusedWith(variable, 'name')
    // Names that only contain the prefix, or start like it, are the editor's.
    for (const id of ['my-shade-card', 'shaded', 'shade', 'sites', 'mysite-x']) {
      const styles = siteStyles()
      styles.classes.push({ id, name: 'Fine', rules: [] })
      expect(codes(styles), id).toEqual([])
    }
  })

  it('keys local styles by tree, then node', () => {
    const flat = siteStyles() as unknown as { local: unknown }
    flat.local = { hero01: { rules: [{ declarations: { color: hex('#000') } }] } }
    refusedWith(flat, 'structure')
    const notObject = siteStyles() as unknown as { local: unknown }
    notObject.local = { 'page-1': [] }
    refusedWith(notObject, 'structure')
    const many = siteStyles()
    many.local = Object.fromEntries(Array.from({ length: 3 }, (_, tree) => [`t${tree}`, Object.fromEntries(Array.from({ length: 2000 }, (_, node) => [`n${node}`, { rules: [] }]))]))
    refusedWith(many, 'too-large')
  })

  it('refuses two trees whose styles would share one hook (treeHook)', () => {
    const styles = siteStyles()
    // A pair whose 32-bit hashes collide, found by search.
    styles.local = { 'page-2794': { a: { rules: [] } }, 'page-64060': { b: { rules: [] } } }
    refusedWith(styles, 'reference')
  })

  it('refuses duplicates', () => {
    const styles = siteStyles()
    styles.classes.push({ ...styles.classes[0]! })
    styles.breakpoints.push({ id: 'mobile', width: 500 }, { id: 'phone', width: 767 })
    styles.variables[1]!.variables.push({ name: 'brand', type: 'color', values: { light: hex('#000') } })
    styles.classes[1]!.rules.push({ state: 'hover', declarations: {} })
    expect(codes(styles).filter(code => code === 'duplicate')).toHaveLength(5)
  })

  it('refuses labels with control characters, and keeps class names out of the CSS', () => {
    const styles = siteStyles()
    styles.classes[0]!.name = 'Card\u0000'
    refusedWith(styles, 'structure')
    const named = siteStyles()
    named.classes[1]!.name = '}</style><script>alert(1)</script>'
    const result = compileStyles(named)
    expect(result.ok && result.css).not.toContain('script')
  })
})

describe('validateStyles: references', () => {
  it('refuses rules for breakpoints and container queries that do not exist, or both at once', () => {
    refusedWith(withDeclarations({ color: hex('#000') }, { breakpoint: 'watch' }), 'reference')
    refusedWith(withDeclarations({ color: hex('#000') }, { container: 'nope' }), 'reference')
    refusedWith(withDeclarations({ color: hex('#000') }, { container: 'card-wide', breakpoint: 'mobile' }), 'structure')
  })

  it('refuses a container query on a class that is not a container, or without a width', () => {
    const styles = siteStyles()
    styles.containers!.push({ id: 'on-card', container: 'card', minWidth: 300 }, { id: 'empty', container: 'card-grid' })
    expect(codes(styles)).toEqual(['reference', 'structure'])
  })

  it('refuses variables that do not exist, have another type, or refer back to themselves', () => {
    refusedWith(withDeclarations({ color: ref('missing') }), 'variable')
    refusedWith(withDeclarations({ color: ref('space-m') }), 'variable')
    refusedWith(withDeclarations({ 'padding-top': ref('brand') }), 'variable')
    const loop = siteStyles()
    loop.variables[0]!.variables.push(
      { name: 'a', type: 'color', values: { light: ref('b') } },
      { name: 'b', type: 'color', values: { light: hex('#000'), dark: ref('a') } }
    )
    expect(codes(loop)).toEqual(['variable', 'variable'])
  })

  it('needs a value for the default mode and refuses modes the collection has not', () => {
    const styles = siteStyles()
    styles.variables[0]!.variables[2]!.values = { dark: hex('#000') }
    refusedWith(styles, 'structure')
    const other = siteStyles()
    other.variables[1]!.variables[0]!.values = { light: rem(1), dark: rem(2) }
    refusedWith(other, 'structure')
  })
})

describe('validateStyles: nothing free reaches CSS', () => {
  it('refuses properties off the allow-list: at-rules, custom properties, vendor hacks', () => {
    for (const property of ['@import', '@import url(evil.css)', '--x', 'behavior', '-moz-binding', 'transform', 'color;background', 'color:red;x', 'Color', 'constructor', '}body{color', 'expression']) {
      refusedWith(withDeclarations({ [property]: keyword('none') }), 'property')
    }
  })

  it('refuses text where a value should be, and values with the wrong shape', () => {
    for (const value of ['red', 'red;}body{color:red', 'expression(alert(1))', 42, null, [], { kind: 'css', value: 'red' }, { kind: 'color', hex: '#fff', extra: 1 }, { kind: 'color' }]) {
      expect(codes(withDeclarations({ color: value })).length, JSON.stringify(value)).toBeGreaterThan(0)
    }
  })

  it('refuses keywords that are not the property\'s, including ones that would close a block', () => {
    for (const value of ['red;}', 'block}', 'flex !important', 'none\\', 'inline-block;color:red', 'expression(1)', 'url(x)', 'BLOCK']) {
      refusedWith(withDeclarations({ display: keyword(value) }), 'keyword')
    }
  })

  it('refuses colours that are not hex', () => {
    for (const value of ['red', '#ggg', '#12345', '#fff;', 'rgb(0,0,0)', '#fff}body{', 'expression(1)', '#ffffffff00']) {
      refusedWith(withDeclarations({ color: hex(value) }), 'value')
    }
  })

  it('refuses units the property does not take, and units that are not units', () => {
    refusedWith(withDeclarations({ 'padding-top': { kind: 'length', value: 1, unit: 'fr' } }), 'unit')
    refusedWith(withDeclarations({ 'border-top-width': { kind: 'length', value: 1, unit: '%' } }), 'unit')
    for (const unit of ['px;', 'px}', 'em)', 'q', '', 'PX']) refusedWith(withDeclarations({ width: { kind: 'length', value: 1, unit } }), 'unit')
  })

  it('refuses numbers that are not finite or out of range', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, 1e21, '1', -1]) {
      expect(codes(withDeclarations({ 'padding-top': { kind: 'length', value, unit: 'px' } })).length, String(value)).toBeGreaterThan(0)
    }
    refusedWith(withDeclarations({ opacity: { kind: 'number', value: 2 } }), 'range')
    refusedWith(withDeclarations({ 'z-index': { kind: 'number', value: 1.5 } }), 'range')
  })

  it('refuses font names that would end the string or the declaration', () => {
    for (const family of ['Evil"}body{', 'A;B', 'A,B', 'O\'Brien', 'a\\', '', ' Inter', 'x'.repeat(64), 'Inter</style>']) {
      refusedWith(withDeclarations({ 'font-family': { kind: 'font', families: [family] } }), 'value')
    }
  })

  it('refuses images that are not the media library\'s or the site\'s: no url(), data:, javascript:, other hosts', () => {
    for (const path of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://evil.example/a.png', '//evil.example/a.png', 'images/a.png', '/a.png")', '/a.png\'', '/a(1).png', '/a b.png', '/a\\b.png', '/../a.png', '/a/./b.png', '/a.png\n', `/${'a'.repeat(501)}`]) {
      refusedWith(withDeclarations({ 'background-image': { kind: 'image', path } }), 'url')
    }
    refusedWith(withDeclarations({ 'background-image': { kind: 'image', mediaId: '../../etc/passwd' } }), 'url')
    refusedWith(withDeclarations({ 'background-image': { kind: 'image', url: 'https://evil.example/a.png' } }), 'structure')
    expect(sitePathProblem('/images/hero%20one.webp')).toBeNull()
  })

  it('refuses percent-escaped dot segments and separators in image paths', () => {
    for (const path of ['/uploads/%2e%2e/%2e%2e/api/x', '/uploads/%2E%2E/x.png', '/uploads/.%2e/x.png', '/uploads/%2e/x.png', '/uploads/..%2fapi', '/uploads/a%2Fb.png', '/uploads/a%5cb.png']) {
      expect(sitePathProblem(path), path).not.toBeNull()
      refusedWith(withDeclarations({ 'background-image': { kind: 'image', path } }), 'url')
    }
    expect(sitePathProblem('/uploads/a.b.c%20d.webp')).toBeNull()
  })

  it('allows content only on ::before and ::after, as text without control characters', () => {
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x' } }), 'property')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x' } }, { pseudo: 'placeholder' }), 'property')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'a\nb' } }, { pseudo: 'before' }), 'value')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x'.repeat(101) } }, { pseudo: 'before' }), 'value')
    expect(codes(withDeclarations({ content: { kind: 'string', value: '"}</style>' } }, { pseudo: 'before' }))).toEqual([])
  })

  it('takes the checked state, for a checked input and what holds one', () => {
    expect(codes(withDeclarations({ 'background-color': hex('#000') }, { state: 'checked' }))).toEqual([])
    expect(codes(withDeclarations({ 'background-color': hex('#000') }, { state: 'checked', breakpoint: 'mobile' }))).toEqual([])
    refusedWith(withDeclarations({ color: hex('#000') }, { state: 'has-checked' }), 'structure')
  })

  it('limits selectors to the states and pseudo-elements', () => {
    for (const state of ['visited', 'hover;', 'not(.a)', 'hover, body', 'focus-within']) refusedWith(withDeclarations({ color: hex('#000') }, { state }), 'structure')
    for (const pseudo of ['selection', 'before, body', 'first-line', '-webkit-scrollbar']) refusedWith(withDeclarations({ color: hex('#000') }, { pseudo }), 'structure')
  })

  it('checks the parts of compound values', () => {
    refusedWith(withDeclarations({ 'box-shadow': { kind: 'shadow', layers: [{ x: px(0), y: px(1), color: hex('red') }] } }), 'value')
    refusedWith(withDeclarations({ 'box-shadow': { kind: 'shadow', layers: [{ x: px(0), y: px(1), blur: px(-1), color: hex('#000') }] } }), 'range')
    refusedWith(withDeclarations({ 'box-shadow': { kind: 'shadow', layers: [] } }), 'value')
    refusedWith(withDeclarations({ 'background-image': { kind: 'gradient', angle: 90, stops: [{ color: hex('#000') }] } }), 'value')
    refusedWith(withDeclarations({ 'background-image': { kind: 'gradient', angle: 90, stops: [{ color: ref('space-m') }, { color: hex('#000'), at: 101 }] } }), 'variable')
    refusedWith(withDeclarations({ 'grid-template-columns': { kind: 'tracks', repeat: 'auto-fit;', tracks: [rem(1)] } }), 'value')
    const radial = (value: Record<string, unknown>) => withDeclarations({ 'background-image': { kind: 'radial-gradient', stops: [{ color: hex('#fff') }, { color: hex('#000') }], ...value } })
    refusedWith(radial({ shape: 'square' }), 'keyword')
    refusedWith(radial({ size: 'cover' }), 'keyword')
    refusedWith(radial({ size: '10px' }), 'keyword')
    refusedWith(radial({ position: { x: 50, y: 101 } }), 'range')
    refusedWith(radial({ position: { x: 50 } }), 'structure')
    refusedWith(radial({ repeating: 'yes' }), 'structure')
    refusedWith(radial({ stops: [{ color: hex('#fff') }] }), 'value')
    refusedWith(radial({ stops: [{ color: hex('#fff'), at: { kind: 'length', value: 1, unit: 'vw' } }, { color: hex('#000') }] }), 'unit')
    refusedWith(radial({ stops: [{ color: hex('#fff'), at: px(-1) }, { color: hex('#000') }] }), 'range')
    refusedWith(radial({ stops: [{ color: hex('#fff'), at: { kind: 'angle', value: 1, unit: 'deg' } }, { color: hex('#000') }] }), 'value')
    refusedWith(withDeclarations({ 'background-image': { kind: 'gradient', angle: 0, stops: [{ color: hex('#fff'), at: { kind: 'length', value: 1, unit: '%' } }, { color: hex('#000') }] } }), 'unit')
    refusedWith(withDeclarations({ color: { kind: 'radial-gradient', stops: [{ color: hex('#fff') }, { color: hex('#000') }] } }), 'value')
    const calc = (property: string, value: Record<string, unknown>) => withDeclarations({ [property]: { kind: 'calc', left: { kind: 'length', value: 100, unit: '%' }, operator: '-', right: px(96), ...value } })
    expect(codes(calc('width', {}))).toEqual([])
    expect(codes(calc('width', { operator: '+', right: { kind: 'length', value: 2, unit: 'vw' } }))).toEqual([])
    refusedWith(calc('width', { operator: '*' }), 'value')
    refusedWith(calc('width', { right: { kind: 'length', value: 1, unit: 'fr' } }), 'unit')
    refusedWith(calc('width', { right: num(2) }), 'value')
    refusedWith(calc('width', { left: { kind: 'length', value: 1e9, unit: 'px' } }), 'range')
    refusedWith(calc('width', { extra: true }), 'structure')
    // Only where the property's entry says so: not in a font size, nor in a size variable.
    refusedWith(calc('font-size', {}), 'value')
    const variable = siteStyles()
    variable.variables[1]!.variables.push({ name: 'inset', type: 'size', values: { light: { kind: 'calc', left: px(1), operator: '+', right: rem(1) } } })
    refusedWith(variable, 'value')
    refusedWith(withDeclarations({ 'grid-template-columns': { kind: 'tracks', tracks: [keyword('subgrid')] } }), 'keyword')
    refusedWith(withDeclarations({ 'grid-column': { kind: 'placement', start: 0 } }), 'range')
    refusedWith(withDeclarations({ 'grid-column': { kind: 'placement', end: 2, span: 2 } }), 'value')
    refusedWith(withDeclarations({ 'font-size': { kind: 'fluid', min: { kind: 'length', value: 1, unit: 'vw' }, max: rem(2) } }), 'unit')
    refusedWith(withDeclarations({ 'font-size': { kind: 'fluid', min: rem(1), max: rem(2), minViewport: 1200, maxViewport: 400 } }), 'range')
    refusedWith(withDeclarations({ translate: { kind: 'list', items: [px(1), px(2), px(3)] } }), 'value')
    refusedWith(withDeclarations({ translate: { kind: 'list', items: [{ kind: 'list', items: [px(1)] }] } }), 'value')
    // A background's size: a width and a height, or one keyword that stands alone.
    expect(validateStyles(withDeclarations({ 'background-size': { kind: 'list', items: [px(32), keyword('auto')] } })).ok).toBe(true)
    refusedWith(withDeclarations({ 'background-size': { kind: 'list', items: [keyword('cover'), px(32)] } }), 'keyword')
    refusedWith(withDeclarations({ 'background-size': { kind: 'list', items: [px(1), px(2), px(3)] } }), 'value')
  })
})

describe('validateStyles: values CSS would drop', () => {
  const fr = (value: number) => ({ kind: 'length', value, unit: 'fr' })
  const columns = (value: unknown) => withDeclarations({ 'grid-template-columns': value })

  it('refuses auto-fill and auto-fit of sizes that are not fixed, and fr as a minmax() minimum', () => {
    refusedWith(columns({ kind: 'tracks', repeat: 'auto-fit', tracks: [fr(1)] }), 'value')
    refusedWith(columns({ kind: 'tracks', repeat: 'auto-fill', tracks: [keyword('auto')] }), 'value')
    refusedWith(columns({ kind: 'tracks', repeat: 'auto-fit', tracks: [{ kind: 'minmax', min: keyword('min-content'), max: fr(1) }] }), 'value')
    refusedWith(columns({ kind: 'tracks', tracks: [{ kind: 'minmax', min: fr(1), max: px(100) }] }), 'value')
    refusedWith(columns({ kind: 'tracks', repeat: 3, tracks: [{ kind: 'minmax', min: fr(1), max: fr(2) }] }), 'value')
    // What CSS takes.
    for (const value of [
      { kind: 'tracks', repeat: 'auto-fit', tracks: [{ kind: 'minmax', min: rem(16), max: fr(1) }] },
      { kind: 'tracks', repeat: 'auto-fill', tracks: [px(100), { kind: 'length', value: 20, unit: '%' }] },
      { kind: 'tracks', repeat: 'auto-fill', tracks: [{ kind: 'minmax', min: keyword('auto'), max: px(200) }] },
      { kind: 'tracks', repeat: 3, tracks: [fr(1), keyword('auto'), { kind: 'minmax', min: keyword('min-content'), max: fr(1) }] },
      { kind: 'tracks', tracks: [fr(1), fr(2)] }
    ]) expect(codes(columns(value)), JSON.stringify(value)).toEqual([])
  })

  it('refuses none inside a list, where CSS takes it only on its own', () => {
    refusedWith(withDeclarations({ translate: { kind: 'list', items: [keyword('none'), px(3)] } }), 'keyword')
    refusedWith(withDeclarations({ 'transition-property': { kind: 'list', items: [keyword('none'), keyword('opacity')] } }), 'keyword')
    refusedWith(withDeclarations({ scale: { kind: 'list', items: [keyword('none'), num(1)] } }), 'keyword')
    expect(codes(withDeclarations({ translate: keyword('none') }))).toEqual([])
    // `all` may stand in a list of transitioned properties.
    expect(codes(withDeclarations({ 'transition-property': { kind: 'list', items: [keyword('all'), keyword('opacity')] } }))).toEqual([])
  })

  it('refuses positions CSS cannot read: two keywords on one axis, or a vertical keyword before a length', () => {
    const position = (...items: unknown[]) => withDeclarations({ 'background-position': { kind: 'list', items } })
    for (const items of [[keyword('left'), keyword('right')], [keyword('top'), keyword('bottom')], [keyword('top'), keyword('top')], [keyword('top'), px(10)], [px(10), keyword('left')]]) {
      refusedWith(position(...items), 'value')
      refusedWith(withDeclarations({ 'object-position': { kind: 'list', items } }), 'value')
    }
    for (const items of [[keyword('top'), keyword('left')], [keyword('left'), keyword('top')], [keyword('center'), keyword('center')], [keyword('center'), keyword('right')], [keyword('left'), px(10)], [px(10), keyword('top')], [px(10), px(20)], [keyword('center'), px(5)]]) {
      expect(codes(position(...items)), JSON.stringify(items)).toEqual([])
    }
  })

  it('checks what a variable comes to, in every mode, against the property\'s units and range', () => {
    const sheet = (values: Record<string, unknown>, property: string, type = 'size') => {
      const styles = withDeclarations({ [property]: ref('probe-var') })
      styles.variables[0]!.variables.push({ name: 'probe-var', type, values } as never)
      return styles
    }
    // A percentage where the property takes none; a negative size where it takes none.
    refusedWith(sheet({ light: { kind: 'length', value: 50, unit: '%' } }, 'border-top-width'), 'variable')
    refusedWith(sheet({ light: px(-4) }, 'padding-top'), 'variable')
    // Only in dark mode, and through another variable.
    refusedWith(sheet({ light: px(4), dark: px(-4) }, 'padding-top'), 'variable')
    const chained = sheet({ light: ref('space-m') }, 'border-top-width')
    chained.variables[1]!.variables[0]!.values.light = { kind: 'length', value: 10, unit: '%' }
    refusedWith(chained, 'variable')
    // A number variable out of the property's range or not whole.
    refusedWith(withDeclarations({ opacity: ref('weight-bold') }), 'variable')
    const half = sheet({ light: num(0.5) }, 'z-index', 'number')
    refusedWith(half, 'variable')
    // What the property takes.
    expect(codes(sheet({ light: px(4), dark: px(8) }, 'padding-top'))).toEqual([])
    expect(codes(withDeclarations({ 'opacity': ref('one'), 'font-weight': ref('weight-bold'), 'margin-top': ref('space-m') }))).toEqual([])
    // A variable referring to one whose value its own type refuses: a radius may not be negative.
    const radius = siteStyles()
    radius.variables[1]!.variables.push({ name: 'gap-neg', type: 'size', values: { light: px(-2) } }, { name: 'radius-neg', type: 'radius', values: { light: ref('gap-neg') } })
    refusedWith(radius, 'variable')
  })
})

describe('validateStyles: grid areas, filters, clip shapes and text shadows', () => {
  const areas = (rows: unknown) => withDeclarations({ 'grid-template-areas': { kind: 'areas', rows } })

  it('takes areas whose names form rectangles, and empty cells', () => {
    for (const rows of [
      [['header', 'header', 'header'], ['side', 'main', 'main'], ['side', 'main', 'main']],
      [['a']],
      [[null, 'hero', null], [null, 'hero', null]]
    ]) expect(codes(areas(rows)), JSON.stringify(rows)).toEqual([])
  })

  it('refuses areas that are not rectangles, rows of other lengths and names that are not names', () => {
    // An L, a name in two places, a hole in the middle.
    refusedWith(areas([['a', 'a'], ['a', 'b']]), 'value')
    refusedWith(areas([['a', 'b', 'a']]), 'value')
    refusedWith(areas([['a', 'a', 'a'], ['a', 'b', 'a'], ['a', 'a', 'a']]), 'value')
    refusedWith(areas([['a', 'b'], ['c']]), 'value')
    refusedWith(areas([]), 'value')
    refusedWith(areas([[]]), 'value')
    refusedWith(areas(Array.from({ length: 13 }, () => ['a'])), 'value')
    for (const name of ['A', '1a', 'a b', 'a"', 'a;}body{', '.', '', 'auto', 'span', 'inherit', 'x'.repeat(33)]) {
      refusedWith(areas([[name]]), 'name')
      refusedWith(withDeclarations({ 'grid-area': { kind: 'area', name } }), 'name')
    }
    expect(codes(withDeclarations({ 'grid-area': { kind: 'area', name: 'main-2' } }))).toEqual([])
  })

  it('takes an anchor offset in lengths only, below zero too (scroll-margin, UI review 6a)', () => {
    expect(codes(withDeclarations({ 'scroll-margin-top': { kind: 'length', value: 4, unit: 'rem' } }))).toEqual([])
    expect(codes(withDeclarations({ 'scroll-margin-left': { kind: 'length', value: -8, unit: 'px' } }))).toEqual([])
    refusedWith(withDeclarations({ 'scroll-margin-top': { kind: 'length', value: 10, unit: '%' } }), 'unit')
    refusedWith(withDeclarations({ 'scroll-margin-top': { kind: 'keyword', value: 'auto' } }), 'keyword')
  })

  it('checks every filter function\'s argument', () => {
    const filter = (...functions: unknown[]) => withDeclarations({ filter: { kind: 'filter', functions } })
    refusedWith(filter({ name: 'url', amount: 1 }), 'value')
    refusedWith(filter({ name: 'blur', radius: { kind: 'length', value: 10, unit: '%' } }), 'unit')
    refusedWith(filter({ name: 'blur', radius: px(-1) }), 'range')
    refusedWith(filter({ name: 'grayscale', amount: 2 }), 'range')
    refusedWith(filter({ name: 'brightness', amount: 11 }), 'range')
    refusedWith(filter({ name: 'brightness', amount: '150%' }), 'value')
    refusedWith(filter({ name: 'hue-rotate', angle: px(3) }), 'value')
    refusedWith(filter({ name: 'drop-shadow', x: px(0), y: px(0), spread: px(2), color: hex('#000') }), 'structure')
    refusedWith(filter({ name: 'drop-shadow', x: px(0), y: px(0), color: ref('space-m') }), 'variable')
    refusedWith(filter(), 'value')
    refusedWith(filter(...Array.from({ length: 9 }, () => ({ name: 'invert', amount: 1 }))), 'value')
    refusedWith(withDeclarations({ 'backdrop-filter': { kind: 'filter', functions: [{ name: 'blur', radius: px(4), extra: 1 }] } }), 'structure')
    expect(codes(withDeclarations({ 'backdrop-filter': { kind: 'filter', functions: [{ name: 'blur', radius: px(8) }, { name: 'saturate', amount: 1.8 }] } }))).toEqual([])
  })

  it('checks clip shapes: their lengths, radii and points', () => {
    const clip = (value: Record<string, unknown>) => withDeclarations({ 'clip-path': { kind: 'clip', ...value } })
    refusedWith(clip({ shape: 'path', points: [] }), 'value')
    refusedWith(clip({ shape: 'inset', top: px(0), right: px(0), bottom: px(0) }), 'structure')
    refusedWith(clip({ shape: 'inset', top: px(-1), right: px(0), bottom: px(0), left: px(0) }), 'range')
    refusedWith(clip({ shape: 'circle', radius: 'farthest-corner' }), 'keyword')
    refusedWith(clip({ shape: 'circle', radius: { kind: 'length', value: 1, unit: 'fr' } }), 'unit')
    refusedWith(clip({ shape: 'ellipse', at: { x: px(0) } }), 'structure')
    refusedWith(clip({ shape: 'polygon', points: [{ x: px(0), y: px(0) }, { x: px(1), y: px(1) }] }), 'value')
    refusedWith(clip({ shape: 'polygon', points: Array.from({ length: 25 }, () => ({ x: px(0), y: px(0) })) }), 'value')
    refusedWith(clip({ shape: 'polygon', points: [{ x: px(0), y: px(0) }, { x: px(1), y: px(1) }, { x: 'calc(1px)', y: px(0) }] }), 'value')
    expect(codes(clip({ shape: 'ellipse' }))).toEqual([])
  })

  it('takes a text shadow without spread or inset, from a value or a shadow variable', () => {
    const shadow = (layer: Record<string, unknown>) => withDeclarations({ 'text-shadow': { kind: 'shadow', layers: [{ x: px(1), y: px(1), color: hex('#000'), ...layer }] } })
    expect(codes(shadow({ blur: px(2) }))).toEqual([])
    refusedWith(shadow({ spread: px(2) }), 'value')
    refusedWith(shadow({ inset: true }), 'value')
    expect(codes(withDeclarations({ 'text-shadow': ref('shadow-s') }))).toEqual([])
    const spread = withDeclarations({ 'text-shadow': ref('shadow-s') })
    spread.variables[1]!.variables.find(variable => variable.name === 'shadow-s')!.values.light = { kind: 'shadow', layers: [{ x: px(0), y: px(1), spread: px(2), color: hex('#000') }] }
    refusedWith(spread, 'variable')
  })

  it('compiles areas into strings the output check passes, and nothing else in a string', () => {
    const result = compileStyles(areas([['header', 'header'], [null, 'main']]))
    expect(result.ok && result.css).toContain('grid-template-areas:"header header" ". main"')
  })
})
