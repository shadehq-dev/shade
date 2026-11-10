import { describe, expect, it } from 'vitest'
import { compileStyles } from '../src/compile.ts'
import { PROPERTIES, propertySpec, type PropertySpec } from '../src/properties.ts'
import { formatNumber, fluidCss, valueCss, type ValueContext } from '../src/serialize.ts'
import { siteStyles, valid, withDeclarations } from './testing/helpers.ts'
import { validateStyles } from '../src/validate.ts'
import { hex, keyword, num, px, ref, rem, type SingleValue, type StyleValue } from '../src/values.ts'

const context: ValueContext = { fluid: { minViewport: 375, maxViewport: 1440 }, resolveMedia: id => `/uploads/${id}.webp` }

/** A variable of each type in `siteStyles`. */
const VARIABLE_OF = { color: 'brand', size: 'space-m', radius: 'radius-m', font: 'font-body', shadow: 'shadow-s', number: 'one' } as const

/** One valid value of every kind `spec` takes. */
function samples(spec: PropertySpec): SingleValue[] {
  const out: SingleValue[] = []
  if (spec.keywords?.length) out.push(keyword(spec.keywords[0]!))
  if (spec.length) out.push({ kind: 'length', value: Math.max(spec.length.min ?? 1, 1), unit: spec.length.units[0]! })
  if (spec.number) out.push(num(spec.number.integer ? 2 : Math.min(spec.number.max ?? 1, Math.max(spec.number.min ?? 0.5, 0.5))))
  if (spec.fluid) out.push({ kind: 'fluid', min: rem(1), max: rem(2) })
  if (spec.calc) out.push({ kind: 'calc', left: { kind: 'length', value: 100, unit: spec.length!.units.at(-1)! }, operator: '-', right: px(96) })
  if (spec.color) out.push(hex('#123456'))
  if (spec.angle) out.push({ kind: 'angle', value: 45, unit: 'deg' })
  if (spec.time) out.push({ kind: 'time', value: 200, unit: 'ms' })
  if (spec.font) out.push({ kind: 'font', families: ['Inter', 'sans-serif'] })
  if (spec.shadow || spec.textShadow) out.push({ kind: 'shadow', layers: [{ x: px(0), y: px(2), blur: px(4), color: hex('#00000033') }] })
  if (spec.image) out.push({ kind: 'image', path: '/images/hero.webp' }, { kind: 'image', mediaId: '0b0e4f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b' })
  if (spec.gradient) {
    out.push(
      { kind: 'gradient', angle: 90, stops: [{ color: hex('#fff') }, { color: ref('brand'), at: 100 }] },
      { kind: 'gradient', angle: 45, repeating: true, stops: [{ color: hex('#fff'), at: px(0) }, { color: hex('#eee'), at: px(8) }] },
      { kind: 'radial-gradient', shape: 'circle', stops: [{ color: hex('#e5e5e5'), at: px(1) }, { color: hex('#0000'), at: px(1) }] },
      { kind: 'radial-gradient', repeating: true, size: 'closest-side', position: { x: 25, y: 75 }, stops: [{ color: ref('brand') }, { color: hex('#fff'), at: 20 }] }
    )
  }
  if (spec.tracks) out.push({ kind: 'tracks', repeat: 'auto-fit', tracks: [{ kind: 'minmax', min: rem(16), max: { kind: 'length', value: 1, unit: 'fr' } }] })
  if (spec.placement) out.push({ kind: 'placement', start: 1, span: 2 })
  if (spec.ratio) out.push({ kind: 'ratio', width: 16, height: 9 })
  if (spec.string) out.push({ kind: 'string', value: 'New' })
  if (spec.areas) out.push({ kind: 'areas', rows: [['header', 'header'], ['side', 'main'], [null, 'main']] })
  if (spec.area) out.push({ kind: 'area', name: 'header' })
  if (spec.filter) {
    out.push({ kind: 'filter', functions: [
      { name: 'blur', radius: px(4) }, { name: 'brightness', amount: 1.2 }, { name: 'grayscale', amount: 1 },
      { name: 'hue-rotate', angle: { kind: 'angle', value: 90, unit: 'deg' } },
      { name: 'drop-shadow', x: px(0), y: px(2), blur: px(4), color: ref('brand') }
    ] })
  }
  if (spec.clip) {
    out.push(
      { kind: 'clip', shape: 'inset', top: px(0), right: px(0), bottom: { kind: 'length', value: 10, unit: '%' }, left: px(0), round: px(8) },
      { kind: 'clip', shape: 'circle', radius: { kind: 'length', value: 50, unit: '%' }, at: { x: { kind: 'length', value: 50, unit: '%' }, y: px(20) } },
      { kind: 'clip', shape: 'ellipse', rx: 'farthest-side', ry: rem(4) },
      { kind: 'clip', shape: 'polygon', points: [{ x: px(0), y: px(0) }, { x: { kind: 'length', value: 100, unit: '%' }, y: px(0) }, { x: { kind: 'length', value: 50, unit: '%' }, y: { kind: 'length', value: 100, unit: '%' } }] }
    )
  }
  for (const type of spec.vars ?? []) out.push(ref(VARIABLE_OF[type]))
  return out
}

/** A value of a kind `spec` doesn't take, for the refusals. */
function foreign(spec: PropertySpec): StyleValue {
  if (!spec.color) return hex('#ff0000')
  if (!spec.image) return { kind: 'image', path: '/a.png' }
  return { kind: 'ratio', width: 1, height: 1 }
}

describe('the property allow-list', () => {
  const names = Object.keys(PROPERTIES)

  it('has only longhands of real CSS properties, in lowercase', () => {
    for (const name of names) expect(name, name).toMatch(/^[a-z]+(-[a-z]+)*$/)
    for (const shorthand of ['margin', 'padding', 'border', 'background', 'font', 'gap', 'inset', 'flex', 'transition', 'outline', 'text-decoration', 'border-radius', 'grid', 'container']) {
      expect(propertySpec(shorthand), shorthand).toBeUndefined()
    }
  })

  it('reads specs by own key only', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) expect(propertySpec(name)).toBeUndefined()
  })

  it.each(names)('%s takes every kind its entry lists and compiles each', (name) => {
    const spec = PROPERTIES[name]!
    const values: StyleValue[] = samples(spec)
    // A list of two of the first sample that may stand in a list (`none` stands alone).
    const listItem = samples(spec).find(sample => !(sample.kind === 'keyword' && sample.value === 'none'))
      ?? keyword(spec.keywords!.find(word => word !== 'none')!)
    if (spec.list) values.push({ kind: 'list', items: [listItem, listItem] })
    expect(values.length).toBeGreaterThan(0)
    for (const value of values) {
      const rule = spec.string ? { pseudo: 'before' } : {}
      const result = compileStyles(withDeclarations({ [name]: value }, rule), { resolveMedia: context.resolveMedia })
      expect(result.ok, `${name}: ${JSON.stringify(value)} ${result.ok ? '' : JSON.stringify(result.issues)}`).toBe(true)
      if (result.ok) expect(result.css).toContain(`${name}:${valueCss(value, name, context)}`)
    }
  })

  it.each(names)('%s refuses a kind it does not take, and an unknown keyword', (name) => {
    const spec = PROPERTIES[name]!
    const rule = spec.string ? { pseudo: 'before' } : {}
    expect(validateStyles(withDeclarations({ [name]: foreign(spec) }, rule)).ok, name).toBe(false)
    expect(validateStyles(withDeclarations({ [name]: keyword('red;}body{color:red') }, rule)).ok, name).toBe(false)
    if (!spec.list) expect(validateStyles(withDeclarations({ [name]: { kind: 'list', items: samples(spec).slice(0, 1) } }, rule)).ok, name).toBe(false)
  })

  it('takes inherit, initial and unset everywhere, but not inside a list or in a variable', () => {
    for (const global of ['inherit', 'initial', 'unset']) {
      expect(validateStyles(withDeclarations({ color: keyword(global) })).ok).toBe(true)
      expect(validateStyles(withDeclarations({ translate: { kind: 'list', items: [keyword(global), px(1)] } })).ok).toBe(false)
    }
    const styles = siteStyles()
    styles.variables[0]!.variables.push({ name: 'x', type: 'color', values: { light: keyword('inherit') } })
    expect(validateStyles(styles).ok).toBe(false)
  })
})

describe('values as CSS', () => {
  const css = (value: StyleValue, property = 'width') => valueCss(value, property, context)

  it('writes numbers with four decimals at most, no exponent, no leading zero, no -0', () => {
    expect(formatNumber(0.5)).toBe('.5')
    expect(formatNumber(-0.25)).toBe('-.25')
    expect(formatNumber(1 / 3)).toBe('.3333')
    expect(formatNumber(-0.00001)).toBe('0')
    expect(formatNumber(100000)).toBe('100000')
    expect(formatNumber(0.0001)).toBe('.0001')
  })

  it('writes every kind', () => {
    expect(css(px(12))).toBe('12px')
    expect(css({ kind: 'length', value: 50, unit: '%' })).toBe('50%')
    expect(css(num(1.5))).toBe('1.5')
    expect(css({ kind: 'angle', value: -90, unit: 'deg' })).toBe('-90deg')
    expect(css({ kind: 'time', value: 0.2, unit: 's' })).toBe('.2s')
    expect(css(hex('#AbCdEf'))).toBe('#abcdef')
    expect(css(keyword('fit-content'))).toBe('fit-content')
    expect(css(ref('space-m'))).toBe('var(--space-m)')
    expect(css({ kind: 'font', families: ['Segoe UI', 'Inter', '-apple-system', 'system-ui', 'sans-serif'] })).toBe('"Segoe UI","Inter",-apple-system,system-ui,sans-serif')
    expect(css({ kind: 'shadow', layers: [{ x: px(0), y: px(1), color: hex('#000') }, { x: px(0), y: px(4), blur: px(8), spread: px(-2), color: ref('brand'), inset: true }] }))
      .toBe('0px 1px #000,inset 0px 4px 8px -2px var(--brand)')
    expect(css({ kind: 'image', path: '/images/hero.webp' })).toBe('url("/images/hero.webp")')
    expect(css({ kind: 'image', mediaId: 'abc' })).toBe('url("/uploads/abc.webp")')
    expect(css({ kind: 'gradient', angle: 180, stops: [{ color: hex('#fff'), at: 0 }, { color: ref('brand'), at: 100 }] })).toBe('linear-gradient(180deg,#fff 0%,var(--brand) 100%)')
    expect(css({ kind: 'gradient', angle: 45, repeating: true, stops: [{ color: hex('#fff') }, { color: hex('#eee'), at: rem(0.5) }] })).toBe('repeating-linear-gradient(45deg,#fff,#eee .5rem)')
    expect(css({ kind: 'radial-gradient', stops: [{ color: hex('#fff') }, { color: hex('#000') }] })).toBe('radial-gradient(#fff,#000)')
    expect(css({ kind: 'radial-gradient', shape: 'circle', stops: [{ color: hex('#E5E5E5'), at: px(1) }, { color: hex('#0000'), at: px(1) }] })).toBe('radial-gradient(circle,#e5e5e5 1px,#0000 1px)')
    expect(css({ kind: 'radial-gradient', size: 'closest-side', position: { x: 0, y: 100 }, stops: [{ color: hex('#fff') }, { color: hex('#000'), at: 50 }] })).toBe('radial-gradient(closest-side at 0% 100%,#fff,#000 50%)')
    expect(css({ kind: 'radial-gradient', repeating: true, shape: 'ellipse', size: 'farthest-corner', position: { x: 50, y: 50 }, stops: [{ color: hex('#fff') }, { color: hex('#000'), at: px(10) }] }))
      .toBe('repeating-radial-gradient(ellipse farthest-corner at 50% 50%,#fff,#000 10px)')
    expect(css({ kind: 'calc', left: { kind: 'length', value: 100, unit: '%' }, operator: '-', right: px(96) })).toBe('calc(100% - 96px)')
    expect(css({ kind: 'calc', left: rem(1), operator: '+', right: { kind: 'length', value: 2, unit: 'vw' } })).toBe('calc(1rem + 2vw)')
    expect(css({ kind: 'tracks', tracks: [{ kind: 'length', value: 1, unit: 'fr' }, { kind: 'length', value: 2, unit: 'fr' }, keyword('auto')] })).toBe('1fr 2fr auto')
    expect(css({ kind: 'tracks', repeat: 3, tracks: [{ kind: 'minmax', min: keyword('min-content'), max: { kind: 'length', value: 1, unit: 'fr' } }] })).toBe('repeat(3,minmax(min-content,1fr))')
    expect(css({ kind: 'placement', start: 1, end: -1 })).toBe('1/-1')
    expect(css({ kind: 'placement', span: 2 })).toBe('span 2')
    expect(css({ kind: 'placement', start: 2, span: 3 })).toBe('2/span 3')
    expect(css({ kind: 'ratio', width: 16, height: 9 })).toBe('16/9')
    expect(css({ kind: 'list', items: [px(4), { kind: 'length', value: -50, unit: '%' }] }, 'translate')).toBe('4px -50%')
    expect(css({ kind: 'list', items: [keyword('opacity'), keyword('translate')] }, 'transition-property')).toBe('opacity,translate')
    expect(css({ kind: 'list', items: [px(32), px(32)] }, 'background-size')).toBe('32px 32px')
    expect(css({ kind: 'list', items: [keyword('left'), px(10)] }, 'transform-origin')).toBe('left 10px')
    expect(css({ kind: 'areas', rows: [['header', 'header'], [null, 'main']] }, 'grid-template-areas')).toBe('"header header" ". main"')
    expect(css({ kind: 'area', name: 'main' }, 'grid-area')).toBe('main')
    expect(css({ kind: 'filter', functions: [
      { name: 'blur', radius: rem(0.5) }, { name: 'contrast', amount: 1.25 }, { name: 'sepia', amount: 0.5 },
      { name: 'hue-rotate', angle: { kind: 'angle', value: 0.5, unit: 'turn' } },
      { name: 'drop-shadow', x: px(0), y: px(2), color: hex('#00000033') }
    ] }, 'filter')).toBe('blur(.5rem) contrast(1.25) sepia(.5) hue-rotate(.5turn) drop-shadow(0px 2px #00000033)')
    expect(css({ kind: 'clip', shape: 'inset', top: px(0), right: px(0), bottom: { kind: 'length', value: 10, unit: '%' }, left: px(0), round: px(8) }, 'clip-path')).toBe('inset(0px 0px 10% 0px round 8px)')
    expect(css({ kind: 'clip', shape: 'circle' }, 'clip-path')).toBe('circle()')
    expect(css({ kind: 'clip', shape: 'circle', radius: 'farthest-side', at: { x: px(10), y: px(20) } }, 'clip-path')).toBe('circle(farthest-side at 10px 20px)')
    // An ellipse takes both radii or neither: a missing one is CSS's default.
    expect(css({ kind: 'clip', shape: 'ellipse', rx: rem(4) }, 'clip-path')).toBe('ellipse(4rem closest-side)')
    expect(css({ kind: 'clip', shape: 'polygon', points: [{ x: px(0), y: px(0) }, { x: px(10), y: px(0) }, { x: px(5), y: px(10) }] }, 'clip-path')).toBe('polygon(0px 0px,10px 0px,5px 10px)')
    expect(css({ kind: 'shadow', layers: [{ x: px(1), y: px(1), blur: px(2), color: hex('#000') }] }, 'text-shadow')).toBe('1px 1px 2px #000')
  })

  it('writes a CSS string with everything but letters, digits and spaces escaped', () => {
    expect(css({ kind: 'string', value: 'Hi there' }, 'content')).toBe('"Hi there"')
    expect(css({ kind: 'string', value: '"}</style><script>' }, 'content')).toBe('"\\22 \\7d \\3c \\2f style\\3e \\3c script\\3e "')
    expect(css({ kind: 'string', value: '→ ✓' }, 'content')).toBe('"\\2192  \\2713 "')
    expect(css({ kind: 'string', value: '\\' }, 'content')).toBe('"\\5c "')
  })

  it('writes a fluid value as clamp() over the viewport range, growing or shrinking', () => {
    // 16px at 375px wide to 32px at 1440px: 16 / 1065 px per px.
    expect(fluidCss({ kind: 'fluid', min: rem(1), max: rem(2) }, context.fluid)).toBe('clamp(1rem,.6479rem + 1.5023vw,2rem)')
    expect(fluidCss({ kind: 'fluid', min: px(20), max: px(40), minViewport: 400, maxViewport: 1200 }, context.fluid)).toBe('clamp(20px,.625rem + 2.5vw,40px)')
    expect(fluidCss({ kind: 'fluid', min: rem(3), max: rem(2), minViewport: 400, maxViewport: 1200 }, context.fluid)).toBe('clamp(2rem,3.5rem - 2vw,3rem)')
    expect(fluidCss({ kind: 'fluid', min: rem(1), max: px(16) }, context.fluid)).toBe('1rem')
  })

  it('leaves out an image whose media no longer resolves, or resolves to an unsafe address', () => {
    expect(valueCss({ kind: 'image', mediaId: 'gone' }, 'background-image', { ...context, resolveMedia: () => null })).toBeNull()
    for (const url of ['javascript:alert(1)', 'data:image/svg+xml,<svg>', '//evil.example/a.png', 'http:/example.com/a.png', '/a.png") ; x', '/a b.png', '/a\\b.png', '/a\'.png', '/a(1).png', '/../secret']) {
      expect(valueCss({ kind: 'image', mediaId: 'x' }, 'background-image', { ...context, resolveMedia: () => url }), url).toBeNull()
    }
    expect(valueCss({ kind: 'image', mediaId: 'x' }, 'background-image', { ...context, resolveMedia: () => 'https://cdn.example.com/media/a.webp?w=800' })).toBe('url("https://cdn.example.com/media/a.webp?w=800")')
    // The media library's address on a developer's machine is http; a path written in the styles stays on the site.
    expect(valueCss({ kind: 'image', mediaId: 'x' }, 'background-image', { ...context, resolveMedia: () => 'http://localhost:3000/uploads/a.webp' })).toBe('url("http://localhost:3000/uploads/a.webp")')
    expect(valueCss({ kind: 'image', path: 'http://example.com/a.png' }, 'background-image', context)).toBeNull()
  })

  it('checks the whole sample site', () => {
    expect(() => valid(siteStyles())).not.toThrow()
  })
})
