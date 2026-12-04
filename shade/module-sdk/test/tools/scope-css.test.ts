import { describe, expect, it } from 'vitest'
import { moduleRootSelector, scopeStylesheet, topLevelRules } from '../../tools/scope-css.ts'

/*
 * A package's stylesheet applies to the module's own markup only (decision 0012): every style rule under
 * `:where([data-shade-plugin="<name>"])`, at the specificity it had, in the layer it had.
 */

const root = ':where([data-shade-plugin=shop])'

/** The selectors of every style rule in a minified stylesheet (inside at-rule blocks too), with what they set. */
function styleRules(css: string): string[] {
  const found: string[] = []
  for (const rule of topLevelRules(css)) {
    const open = rule.indexOf('{')
    const prelude = rule.slice(0, open)
    if (!prelude.startsWith('@')) found.push(prelude)
    else if (/^@(media|supports|layer|container)\b/.test(prelude)) found.push(...styleRules(rule.slice(open + 1, -1)))
  }
  return found
}

describe('a package’s stylesheet, scoped to the plugin’s markup', () => {
  it('puts every style rule under the plugin’s root, without changing its specificity, in the layer it had', () => {
    const css = scopeStylesheet([
      '@layer utilities{.hidden{display:none}.flex-col{flex-direction:column}@media (width>=48rem){.md\\:block{display:block}.md\\:flex-row{flex-direction:row}}}',
      '.probe-box[data-v-1234abcd]{border-style:dashed}',
      'body{letter-spacing:3px}',
      'html, .card > .title, .link:hover{color:red}',
      '@supports (display:grid){.grid-box{display:grid}}'
    ].join('\n'), 'shop')
    expect(css).toContain(`@layer utilities{${root} .hidden{display:none}${root} .flex-col{flex-direction:column}@media (min-width:48rem){${root} .md\\:block{display:block}${root} .md\\:flex-row{flex-direction:row}}}`)
    expect(css).toContain(`${root} .probe-box[data-v-1234abcd]{border-style:dashed}`)
    expect(css).toContain(`${root} body{letter-spacing:3px}`)
    expect(css).toContain(`@supports (display:grid){${root} .grid-box{display:grid}}`)
    const selectors = styleRules(css).flatMap(list => list.split(/,(?![^(]*\))/))
    expect(selectors.length).toBeGreaterThan(6)
    for (const selector of selectors) expect(selector.startsWith(`${root} `), selector).toBe(true)
  })

  it('leaves the at-rules that select nothing as they are: keyframes, fonts, registered properties, layer order', () => {
    const css = scopeStylesheet([
      '@keyframes shop-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}',
      '@font-face{font-family:"shop-Probe";src:url(probe.woff2)}',
      '@property --shop-angle{syntax:"<angle>";inherits:false;initial-value:0deg}',
      '.spinner{animation:1s shop-spin}'
    ].join('\n'), 'shop', { tailwind: [
      '/*! tailwindcss v4 | MIT License */',
      '@layer properties;',
      '@property --tw-shadow{syntax:"*";inherits:false;initial-value:0 0 #0000}'
    ].join('\n') })
    expect(css).toContain('/*! tailwindcss v4 | MIT License */')
    expect(css).toContain('@layer properties;')
    expect(css).toMatch(/@keyframes shop-spin\{(from|0%)\{transform:rotate\(0\)\}to\{transform:rotate\(360deg\)\}\}/)
    expect(css).toContain('@font-face{font-family:shop-Probe;src:url(probe.woff2)}')
    expect(css).toContain('@property --shop-angle{')
    expect(css).toContain('@property --tw-shadow{')
    expect(css).toContain(`${root} .spinner{animation:1s shop-spin}`)
  })

  it('refuses @scope and @import, which would reach past the plugin’s markup, naming the plugin', () => {
    expect(() => scopeStylesheet('@scope (body) { p { color: red } }', 'shop')).toThrow(/plugin "shop".*@scope rule \(@scope\(body\)\)/)
    expect(() => scopeStylesheet('.card{color:red}@media (width>=48rem){@scope (body){p{color:red}}}', 'shop')).toThrow(/plugin "shop".*@scope/)
    expect(() => scopeStylesheet('.card{@scope (body){p{color:red}}}', 'shop')).toThrow(/plugin "shop".*@scope/)
    expect(() => scopeStylesheet('@SC\\6fPE (body){p{color:red}}', 'shop')).toThrow(/@scope/)
    expect(() => scopeStylesheet('@import "https://example.com/theme.css";\n.card{color:red}', 'shop')).toThrow(/plugin "shop".*@import \(@import "https:\/\/example\.com\/theme\.css"\)/)
    expect(() => scopeStylesheet('@import url(theme.css) layer(base);', 'shop')).toThrow(/plugin "shop".*@import/)
    expect(() => scopeStylesheet('.card{color:red}', 'shop', { tailwind: '@import "x.css";' })).toThrow(/@import/)
  })

  it('refuses a global name without the plugin’s prefix in what the plugin wrote, and no other global at-rule', () => {
    const refused = (css: string) => () => scopeStylesheet(css, 'shop')
    expect(refused('@keyframes spin{to{transform:rotate(360deg)}}')).toThrow(/plugin "shop".*@keyframes spin.*must start with "shop-"/)
    expect(refused('@media print{@-webkit-keyframes spin{to{opacity:0}}}')).toThrow(/@keyframes spin/)
    expect(refused('@keyframes "spin"{to{opacity:0}}')).toThrow(/@keyframes spin/)
    expect(refused('@keyframes shopspin{to{opacity:0}}')).toThrow(/@keyframes shopspin/)
    expect(refused('@font-face{font-family:"Public Sans";src:url(x.woff2)}')).toThrow(/plugin "shop".*font family "Public Sans".*must start with "shop-"/)
    expect(refused('@font-face{src:url(x.woff2)}')).toThrow(/font family ""/)
    // A browser takes the last font-family, so a prefixed first one doesn't make the rule the module's.
    expect(refused('@font-face{font-family:shop-a;font-family:"Public Sans";src:url(x.woff2)}')).toThrow(/font family "Public Sans"/)
    expect(refused('@font-face{font-family:"Public Sans";font-family:shop-a;src:url(x.woff2)}')).toThrow(/font family "Public Sans"/)
    expect(refused('@property --tw-shadow{syntax:"*";inherits:false}')).toThrow(/plugin "shop".*@property --tw-shadow.*must start with "--shop-"/)
    expect(refused('@property --shopx{syntax:"*";inherits:false}')).toThrow(/@property --shopx/)
    expect(refused('@counter-style decimal{system:numeric;symbols:"0" "1"}')).toThrow(/@counter-style decimal/)
    expect(refused('@page{margin:0}')).toThrow(/plugin "shop".*@page rule/)
    // Every problem at once.
    expect(refused('@keyframes spin{to{opacity:0}}@keyframes pulse{to{opacity:0}}')).toThrow(/spin[\s\S]*pulse/)
  })

  it('takes Tailwind’s own keyframes and registered properties, the admin’s own, as they are', async () => {
    const { compile } = await import('@tailwindcss/node')
    const compiler = await compile('@import "tailwindcss/theme.css" theme(reference);\n@import "tailwindcss/utilities.css" layer(utilities);', { base: import.meta.dirname, onDependency: () => {} })
    const tailwind = compiler.build(['animate-spin', 'shadow-sm'])
    expect(tailwind).toContain('@keyframes spin')
    const css = scopeStylesheet('', 'shop', { tailwind })
    expect(css).toMatch(/@keyframes spin\{/)
    expect(css).toContain('@property --tw-shadow')
    expect(css).toContain(`${root} .animate-spin{animation:`)
    // The same `@keyframes spin`, written by the module, is refused.
    expect(() => scopeStylesheet(tailwind, 'shop')).toThrow(/@keyframes spin/)
  })

  it('reads braces and semicolons in strings and escapes as text', () => {
    expect(topLevelRules('.a[title="{x;}"]{content:"}"}.b\\{{color:red}@import "x.css";')).toEqual(['.a[title="{x;}"]{content:"}"}', '.b\\{{color:red}', '@import "x.css";'])
    const css = scopeStylesheet('.quote::before{content:"};{"}', 'shop')
    expect(css).toBe(`${root} .quote:before{content:"};{"}`)
  })

  it('takes plugin names only', () => {
    expect(moduleRootSelector('shop-extra')).toBe(':where([data-shade-plugin="shop-extra"])')
    expect(() => moduleRootSelector('x"]) , body {')).toThrow(/not a plugin name/)
  })
})
