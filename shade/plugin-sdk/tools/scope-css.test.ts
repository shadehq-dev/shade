import { describe, expect, it } from 'vitest'
import { pluginRootSelector, scopeStylesheet, topLevelRules } from './scope-css'

/*
 * A package's stylesheet applies to the plugin's own markup only (decision 0056): every style rule under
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
      '/*! tailwindcss v4 | MIT License */',
      '@layer properties;',
      '@keyframes spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}',
      '@font-face{font-family:Probe;src:url(probe.woff2)}',
      '@property --tw-shadow{syntax:"*";inherits:false;initial-value:0 0 #0000}',
      '.spinner{animation:1s spin}'
    ].join('\n'), 'shop')
    expect(css).toContain('/*! tailwindcss v4 | MIT License */')
    expect(css).toContain('@layer properties;')
    expect(css).toMatch(/@keyframes spin\{(from|0%)\{transform:rotate\(0\)\}to\{transform:rotate\(360deg\)\}\}/)
    expect(css).toContain('@font-face{font-family:Probe;src:url(probe.woff2)}')
    expect(css).toContain('@property --tw-shadow{')
    expect(css).toContain(`${root} .spinner{animation:1s spin}`)
  })

  it('reads braces and semicolons in strings and escapes as text', () => {
    expect(topLevelRules('.a[title="{x;}"]{content:"}"}.b\\{{color:red}@import "x.css";')).toEqual(['.a[title="{x;}"]{content:"}"}', '.b\\{{color:red}', '@import "x.css";'])
    const css = scopeStylesheet('.quote::before{content:"};{"}', 'shop')
    expect(css).toBe(`${root} .quote:before{content:"};{"}`)
  })

  it('takes plugin names only', () => {
    expect(pluginRootSelector('shop-extra')).toBe(':where([data-shade-plugin="shop-extra"])')
    expect(() => pluginRootSelector('x"]) , body {')).toThrow(/not a plugin name/)
  })
})
