import { describe, expect, it } from 'vitest'
import { compileStyles, cssProblem } from './compile'
import type { StyleSheet } from './model'
import { classSelector, cssIdentifier } from './serialize'
import { siteStyles, withDeclarations } from './test-helpers'
import { hex, keyword, px, rem } from './values'

function css(styles: unknown, options = {}): string {
  const result = compileStyles(styles, options)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.css
}

/** A deep copy with every object's keys in reverse order, as another client might send them. */
function reversed<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reversed) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reversed(item)])) as T
  return value
}

describe('compileStyles', () => {
  it('writes the sample site as one ordered, minified file (snapshot)', async () => {
    const output = css(siteStyles())
    expect(output).not.toMatch(/\n|\s{2}|;}/)
    // One rule per line in the snapshot, so a change reads as a diff.
    await expect(output.replaceAll('}', '}\n')).toMatchFileSnapshot('./__snapshots__/site.css')
  })

  it('gives the same bytes for the same styles, whatever order their keys come in', () => {
    const output = css(siteStyles())
    expect(css(siteStyles())).toBe(output)
    expect(css(reversed(siteStyles()))).toBe(output)
    const shuffledLocal = siteStyles()
    shuffledLocal.local = { zz: { rules: [{ declarations: { color: hex('#000') } }] }, ...shuffledLocal.local }
    const sortedLocal = siteStyles()
    sortedLocal.local = { ...sortedLocal.local, zz: { rules: [{ declarations: { color: hex('#000') } }] } }
    expect(css(shuffledLocal)).toBe(css(sortedLocal))
  })

  it('writes declarations in the allow-list\'s order', () => {
    expect(css(withDeclarations({ 'color': hex('#000'), 'display': keyword('flex'), 'margin-top': px(1) }))).toContain('.probe{display:flex;margin-top:1px;color:#000}')
  })

  it('writes nothing when the styles are refused', () => {
    const result = compileStyles(withDeclarations({ color: keyword('red;}body{') }))
    expect(result.ok).toBe(false)
    expect(result).not.toHaveProperty('css')
  })

  it('writes variables on :root, the other modes under prefers-color-scheme and data-shade-mode', () => {
    const output = css(siteStyles())
    expect(output.startsWith(':root{--gray-50:#f8fafc;')).toBe(true)
    expect(output).toContain('@media (prefers-color-scheme:dark){:root:not([data-shade-mode]){--brand:#60a5fa;--surface:var(--gray-900);--text:var(--gray-50)}}')
    expect(output).toContain('[data-shade-mode=dark]{--brand:#60a5fa;--surface:var(--gray-900);--text:var(--gray-50)}')
    expect(output).not.toContain('prefers-color-scheme:light')
  })

  it('writes a dark-first collection\'s light values under prefers-color-scheme: light', () => {
    const styles: StyleSheet = { version: 1, base: 'mobile-first', breakpoints: [], classes: [], variables: [{ id: 'night', modes: ['dark', 'light'], variables: [{ name: 'bg', type: 'color', values: { dark: hex('#000'), light: hex('#fff') } }] }] }
    expect(css(styles)).toBe(':root{--bg:#000}@media (prefers-color-scheme:light){:root:not([data-shade-mode]){--bg:#fff}}[data-shade-mode=light]{--bg:#fff}')
  })

  it('orders breakpoints by the base: max-width widest first, or min-width narrowest first', () => {
    const desktop = css(siteStyles())
    expect(desktop.indexOf('@media (max-width:991px)')).toBeLessThan(desktop.indexOf('@media (max-width:767px)'))
    const styles = siteStyles()
    styles.base = 'mobile-first'
    styles.breakpoints = [{ id: 'mobile', width: 992 }, { id: 'tablet', width: 768 }]
    const mobile = css(styles)
    expect(mobile).not.toContain('max-width')
    expect(mobile.indexOf('@media (min-width:768px)')).toBeLessThan(mobile.indexOf('@media (min-width:992px)'))
  })

  it('puts rules under the same query in one block, and leaves out empty rules', () => {
    const output = css(siteStyles())
    expect(output.match(/@media \(max-width:767px\)/g)).toHaveLength(1)
    expect(output).toContain('@media (max-width:767px){.card{padding-top:1rem}[data-shade-style="hero01"]{font-size:1.75rem}}')
    expect(css(withDeclarations({}, { state: 'active' }))).not.toContain('.probe')
  })

  it('makes a container class a query container, with or without a base rule of its own', () => {
    expect(css(siteStyles())).toContain('.card-grid{container:c-card-grid/inline-size;display:grid;row-gap:var(--space-m)}')
    const styles = siteStyles()
    styles.classes[0]!.rules = []
    expect(css(styles)).toContain('.card-grid{container:c-card-grid/inline-size}')
    expect(css(siteStyles())).toContain('@container c-card-grid (min-width:480px){.card{padding-top:2rem}}')
  })

  it('writes a container query with both widths', () => {
    const styles = siteStyles()
    styles.containers![0]!.maxWidth = 799
    expect(css(styles)).toContain('@container c-card-grid (min-width:480px) and (max-width:799px){')
  })

  it('gives every selector the same specificity: one class or attribute, a state in :where(), a pseudo-element', () => {
    const output = css(siteStyles()).replace(/@(media|container) [^{]*\{/g, '')
    const selectors = [...output.matchAll(/([^{}]+)\{/g)].map(match => match[1]!).filter(selector => !selector.startsWith(':root') && !selector.startsWith('[data-shade-mode'))
    expect(selectors.length).toBeGreaterThan(8)
    for (const selector of selectors) expect(selector).toMatch(/^(\.[A-Za-z_-][\w-]*|\[data-shade-style="[\w-]+"\])(:where\(:[a-z-]+\))?(::[a-z]+)?$/)
  })

  it('escapes a class id that starts with a digit', () => {
    expect(cssIdentifier('2col')).toBe('\\32 col')
    expect(cssIdentifier('-1x')).toBe('-\\31 x')
    expect(cssIdentifier('-')).toBe('\\-')
    expect(cssIdentifier('--wide')).toBe('--wide')
    const styles = siteStyles()
    styles.classes.push({ id: '2col', name: 'Two columns', rules: [{ declarations: { display: keyword('grid') } }] })
    expect(css(styles)).toContain(`${classSelector('2col')}{display:grid}`)
  })

  it('resolves media images when compiling, and warns about one that is gone', () => {
    const mediaId = '0b0e4f6a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
    const styles = withDeclarations({ 'background-image': { kind: 'image', mediaId }, 'color': hex('#000') })
    expect(css(styles, { resolveMedia: (id: string) => id === mediaId ? `/uploads/${id}.webp` : null })).toContain(`.probe{color:#000;background-image:url("/uploads/${mediaId}.webp")}`)
    const result = compileStyles(styles, { resolveMedia: () => null })
    expect(result.ok && result.css).toContain('.probe{color:#000}')
    expect(result.ok && result.warnings).toEqual([{ path: 'class probe background-image', message: expect.stringContaining('media library') }])
    const unsafe = compileStyles(styles, { resolveMedia: () => 'javascript:alert(1)' })
    expect(unsafe.ok && unsafe.css).not.toContain('javascript')
    // An address may hold characters the last check looks for elsewhere: an @, a colon, a semicolon.
    for (const url of ['https://cdn.example.com/media/hero@2x.webp', '/uploads/a;b.webp', 'https://cdn.example.com/x.webp?v=1&f=webp#a:b']) {
      expect(css(styles, { resolveMedia: () => url })).toContain(`background-image:url("${url}")`)
    }
  })

  it('writes the fluid range of the sheet, or the default one', () => {
    const styles = withDeclarations({ 'font-size': { kind: 'fluid', min: rem(1), max: rem(2) } })
    expect(css(styles)).toContain('font-size:clamp(1rem,.6479rem + 1.5023vw,2rem)')
    styles.fluid = { minViewport: 320, maxViewport: 1280 }
    expect(css(styles)).toContain('font-size:clamp(1rem,.6667rem + 1.6667vw,2rem)')
  })

  it('keeps a pseudo-element\'s content a string that cannot close anything', () => {
    const output = css(withDeclarations({ content: { kind: 'string', value: '"}</style><script>alert(1)</script>' } }, { pseudo: 'before' }))
    expect(output).toContain('.probe::before{content:"\\22 \\7d \\3c \\2f style\\3e \\3c script\\3e alert\\28 1\\29 \\3c \\2f script\\3e "}')
    expect(output).not.toContain('<')
    expect(cssProblem(output)).toBeNull()
  })
})

describe('cssProblem: the last check on the output', () => {
  it('passes what the compiler writes', () => {
    expect(cssProblem(css(siteStyles()))).toBeNull()
    expect(cssProblem('')).toBeNull()
  })

  it('refuses what the compiler never writes', () => {
    const bad = {
      'a <': '.a{color:red}</style><script>',
      '@import': '@import url("/x.css");.a{color:red}',
      '@font-face': '@font-face{font-family:x}',
      'expression': '.a{width:expression(alert(1))}',
      'javascript:': '.a{background-image:url("javascript:alert(1)")}',
      'an unquoted url': '.a{background-image:url(/x.png)}',
      'another host by //': '.a{background-image:url("//evil.example/x.png")}',
      'a raw backslash': '.a{content:"\\"}',
      'an escape without its space': '.a{content:"\\7d"}',
      'a closing brace': '.a{color:red}}body{color:red}',
      'an open block': '.a{color:red',
      'a quote outside a string': '.a{font-family:"x}"}',
      'a single quote': '.a{font-family:\'x\'}',
      'behavior': '.a{behavior:url("/x.htc")}'
    }
    for (const [what, sample] of Object.entries(bad)) expect(cssProblem(sample), what).not.toBeNull()
  })
})
