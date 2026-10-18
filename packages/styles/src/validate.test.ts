import { describe, expect, it } from 'vitest'
import { compileStyles } from './compile'
import { MAX_JSON_DEPTH } from './limits'
import { siteStyles, withDeclarations } from './test-helpers'
import { sitePathProblem, validateStyles, type StyleIssueCode } from './validate'
import { hex, keyword, px, ref, rem } from './values'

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
    local.local = { 'constructor': { rules: [] }, 'a b': { rules: [] } }
    expect(codes(local).filter(code => code === 'name')).toHaveLength(2)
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
    for (const property of ['@import', '@import url(evil.css)', '--x', 'behavior', '-moz-binding', 'filter', 'color;background', 'color:red;x', 'Color', 'constructor', '}body{color', 'expression']) {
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

  it('allows content only on ::before and ::after, as text without control characters', () => {
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x' } }), 'property')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x' } }, { pseudo: 'placeholder' }), 'property')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'a\nb' } }, { pseudo: 'before' }), 'value')
    refusedWith(withDeclarations({ content: { kind: 'string', value: 'x'.repeat(101) } }, { pseudo: 'before' }), 'value')
    expect(codes(withDeclarations({ content: { kind: 'string', value: '"}</style>' } }, { pseudo: 'before' }))).toEqual([])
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
    refusedWith(withDeclarations({ 'grid-template-columns': { kind: 'tracks', tracks: [keyword('subgrid')] } }), 'keyword')
    refusedWith(withDeclarations({ 'grid-column': { kind: 'placement', start: 0 } }), 'range')
    refusedWith(withDeclarations({ 'grid-column': { kind: 'placement', end: 2, span: 2 } }), 'value')
    refusedWith(withDeclarations({ 'font-size': { kind: 'fluid', min: { kind: 'length', value: 1, unit: 'vw' }, max: rem(2) } }), 'unit')
    refusedWith(withDeclarations({ 'font-size': { kind: 'fluid', min: rem(1), max: rem(2), minViewport: 1200, maxViewport: 400 } }), 'range')
    refusedWith(withDeclarations({ translate: { kind: 'list', items: [px(1), px(2), px(3)] } }), 'value')
    refusedWith(withDeclarations({ translate: { kind: 'list', items: [{ kind: 'list', items: [px(1)] }] } }), 'value')
  })
})
