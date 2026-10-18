import { cascadeOrder, type PlacedRule } from './cascade'
import { DEFAULT_FLUID_RANGE, MODES, type Mode, type StyleSheet } from './model'
import { PROPERTY_ORDER } from './properties'
import {
  breakpointQuery, classSelector, containerName, containerQuery, localSelector, MODE_ATTRIBUTE, ruleSelector, valueCss,
  type ResolveMedia, type ValueContext
} from './serialize'
import { validateStyles, type StyleIssue } from './validate'

/*
 * The compiler: a site's styles in, one ordered, minified CSS file out, written once at publish (decision 0062).
 * The same styles always give the same bytes, whatever order an object's keys came in, so the output can be compared
 * in snapshot tests and cached by its hash.
 *
 * The file, in order:
 * 1. the variables as custom properties: each collection's default mode on `:root`, then the other modes under
 *    `prefers-color-scheme` (when no mode is picked) and under `[data-shade-mode=…]` (when one is);
 * 2. every rule in cascade order (`cascade.ts`), consecutive rules under the same media or container query sharing
 *    one block.
 */

export interface CompileOptions {
  /** A media library image's address, for background images. An image it can't resolve is left out with a warning. */
  resolveMedia?: ResolveMedia
}

/** Something left out of the CSS that the styles asked for. */
export interface CompileWarning {
  path: string
  message: string
}

export type CompileResult
  = | { ok: true, css: string, warnings: CompileWarning[] }
    | { ok: false, issues: StyleIssue[] }

/**
 * Compiles untrusted styles: validates them first (`validateStyles`) and writes nothing when they fail. The result
 * passes `cssProblem` as a last check, so a bug in the writer can't publish a stylesheet that breaks out of its rules.
 */
export function compileStyles(input: unknown, options: CompileOptions = {}): CompileResult {
  const result = validateStyles(input)
  if (!result.ok) return result
  const warnings: CompileWarning[] = []
  const css = variablesCss(result.styles) + rulesCss(result.styles, options, warnings)
  const problem = cssProblem(css)
  if (problem) throw new Error(`The compiled CSS failed its last check: ${problem}`)
  return { ok: true, css, warnings }
}

const block = (selector: string, declarations: readonly string[]) => declarations.length ? `${selector}{${declarations.join(';')}}` : ''

/** The variables as custom properties, per mode. */
export function variablesCss(styles: StyleSheet): string {
  const defaults: string[] = []
  const byMode = new Map<Mode, { declarations: string[], scheme: boolean }>(MODES.map(mode => [mode, { declarations: [], scheme: false }]))
  const context = valueContext(styles, {})
  for (const collection of styles.variables) {
    const [defaultMode, ...others] = collection.modes
    for (const variable of collection.variables) {
      defaults.push(`--${variable.name}:${valueCss(variable.values[defaultMode!]!, '', context)}`)
      for (const mode of others) {
        const value = variable.values[mode]
        if (value) byMode.get(mode)!.declarations.push(`--${variable.name}:${valueCss(value, '', context)}`)
      }
    }
  }
  let css = block(':root', defaults)
  for (const [mode, { declarations }] of byMode) {
    if (declarations.length) css += `@media (prefers-color-scheme:${mode}){${block(`:root:not([${MODE_ATTRIBUTE}])`, declarations)}}`
  }
  for (const [mode, { declarations }] of byMode) css += block(`[${MODE_ATTRIBUTE}=${mode}]`, declarations)
  return css
}

function valueContext(styles: StyleSheet, options: CompileOptions): ValueContext {
  return { fluid: styles.fluid ?? DEFAULT_FLUID_RANGE, resolveMedia: options.resolveMedia }
}

/** The at-rule a rule stands under, or '' for none. */
function conditionOf(styles: StyleSheet, placed: PlacedRule): string {
  const { breakpoint, container } = placed.rule
  if (breakpoint !== undefined) return breakpointQuery(styles.breakpoints.find(item => item.id === breakpoint)!, styles.base)
  if (container !== undefined) return containerQuery(styles.containers!.find(item => item.id === container)!)
  return ''
}

function rulesCss(styles: StyleSheet, options: CompileOptions, warnings: CompileWarning[]): string {
  const context = valueContext(styles, options)
  const containers = new Map(styles.classes.filter(style => style.container).map(style => [style.id, style.container!]))
  const placed = cascadeOrder(styles)
  // A container class without a base rule still needs one for its container declaration.
  for (const [id] of containers) {
    const style = styles.classes.find(item => item.id === id)!
    if (!style.rules.some(rule => !rule.breakpoint && !rule.container && !rule.state && !rule.pseudo)) {
      const index = styles.classes.indexOf(style)
      placed.push({ source: { kind: 'class', id }, rule: { declarations: {} }, rank: [0, 0, index, 0] })
    }
  }
  placed.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2] || a.rank[3] - b.rank[3])

  let css = ''
  let open = ''
  for (const item of placed) {
    const { source, rule } = item
    const declarations: string[] = []
    const isBase = !rule.breakpoint && !rule.container && !rule.state && !rule.pseudo
    if (source.kind === 'class' && isBase && containers.has(source.id)) declarations.push(`container:${containerName(source.id)}/${containers.get(source.id)}`)
    const properties = Object.keys(rule.declarations).sort((a, b) => PROPERTY_ORDER.get(a)! - PROPERTY_ORDER.get(b)!)
    for (const property of properties) {
      const value = valueCss(rule.declarations[property]!, property, context)
      if (value === null) {
        warnings.push({ path: `${source.kind === 'class' ? `class ${source.id}` : `node ${source.nodeId}`} ${property}`, message: 'An image that is no longer in the media library was left out' })
        continue
      }
      declarations.push(`${property}:${value}`)
    }
    const selector = ruleSelector(source.kind === 'class' ? classSelector(source.id) : localSelector(source.nodeId), rule.state, rule.pseudo)
    const written = block(selector, declarations)
    if (!written) continue
    const condition = conditionOf(styles, item)
    if (condition !== open) {
      if (open) css += '}'
      if (condition) css += `${condition}{`
      open = condition
    }
    css += written
  }
  if (open) css += '}'
  return css
}

/**
 * Why `css` isn't something this compiler could have written, or null. A last check on the output, independent of
 * the writer: no `<` (so it can never close a `<style>` element), no at-rule but `@media` and `@container`, no
 * `expression(`, no `url(` but a quoted safe address, no backslash but a hex escape, braces that balance.
 */
export function cssProblem(css: string): string | null {
  if (css.includes('<')) return 'it contains <'
  // Safe addresses go first: one may hold an `@` (`hero@2x.webp`), and none holds a quote, backslash or brace.
  const withoutUrls = css.replace(/url\("(?:\/(?!\/)|https:\/\/)[A-Za-z0-9._~!$&*+,;=:@/%?#-]*"\)/g, '')
  if (/url\(/i.test(withoutUrls)) return 'it contains a url() that is not a quoted safe address'
  if (/@(?!media |container )/.test(withoutUrls)) return 'it contains an at-rule other than @media or @container'
  if (/expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(withoutUrls)) return 'it contains a script-like value'
  if (/\\(?![0-9a-f]{1,6} )/.test(withoutUrls)) return 'it contains a backslash that is not a hex escape'
  // Strings (font families, node ids, `content`) hold only letters, digits, spaces, dashes, underscores and hex
  // escapes, so once they are taken out, no quote may be left and braces can be counted.
  const withoutStrings = withoutUrls.replace(/"(?:[A-Za-z0-9 _-]|\\[0-9a-f]{1,6} )*"/g, '')
  if (/["']/.test(withoutStrings)) return 'it contains a quote outside a string'
  let depth = 0
  for (const character of withoutStrings) {
    if (character === '{') depth++
    else if (character === '}' && --depth < 0) return 'a brace closes a block it did not open'
  }
  return depth === 0 ? null : 'a block is left open'
}
