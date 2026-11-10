import { optimize } from '@tailwindcss/node'
import { PLUGIN_ROOT_ATTRIBUTE } from '../../features/plugin-manager/shared/admin-host.ts'

/*
 * A package's stylesheet, scoped to the plugin's own markup (decision 0009). The admin links it into every screen
 * once it starts, so a rule that matched anywhere could change the admin's own screens: a package's `w-full`, coming
 * after the admin's stylesheet, beat the admin's `lg:w-[35rem]` on the page editor; a `<style>` block's `body` or
 * `.card` rule would restyle every screen. So every style rule of the stylesheet (its Tailwind classes, its pages'
 * `<style>` blocks, the CSS of what it bundles) is put under `:where([data-shade-plugin="<name>"])`, the element
 * around the plugin's pages, widgets, panels, settings sections and overlays (PluginScope in the admin):
 * - outside the plugin's markup no rule of it ever matches;
 * - inside it, its rules keep their own specificity (`:where` adds none) and come after the admin's, in the same
 *   layers: its Tailwind classes in the admin's `utilities` layer, so `hidden md:block` and `flex-col md:flex-row`
 *   work as in any Tailwind project, whatever classes the admin happens to have.
 * At-rules that select nothing (`@keyframes`, `@font-face`, `@property`, `@layer a, b;`, …) cannot be scoped: they
 * apply to the whole admin. So in what the plugin wrote or bundles (`ownStylesheetProblems`), a `@keyframes`,
 * `@property`, `@counter-style`, `@font-palette-values` or `@position-try` name, and an `@font-face` family, must start
 * with `<plugin>-` (`--<plugin>-` for the dashed ones), so it cannot redefine the admin's `spin` or its fonts; any
 * other global at-rule (`@page`, `@font-feature-values`, `@view-transition`, …) is refused. Tailwind's own output
 * (`options.tailwind`) is exempt: compiled from the admin's theme, its `@keyframes spin` and `@property --tw-*` are
 * the admin's own. `@scope` (`@scope (body)` would reach the whole page) and `@import` (a stylesheet loaded
 * unscoped) are refused anywhere. A selector naming what is outside the plugin's markup (`html`, `:root`, `body`,
 * `.dark .card`) no longer matches: dark mode is Tailwind's `dark:` variant. This keeps mistakes out of the admin's
 * screens, not a hostile plugin: its code runs in the admin as a trusted plugin (0009, "What this is not").
 */

/** At-rules that select no elements, and cannot sit inside a style rule: they stay global. */
const GLOBAL_AT_RULE = /^@(?:-[a-z]+-)?(?:charset|counter-style|font-face|font-feature-values|font-palette-values|import|keyframes|namespace|page|property)\b/i
/** `@layer a, b;`: a statement ordering layers, which selects nothing. */
const LAYER_STATEMENT = /^@layer\b[^{]*;$/i

/** The selector of a plugin's own markup in the admin. */
export function pluginRootSelector(plugin: string): string {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(plugin)) throw new Error(`"${plugin}" is not a plugin name`)
  return `:where([${PLUGIN_ROOT_ATTRIBUTE}="${plugin}"])`
}

/** Where the string starting at `start` (a quote) ends: the index of its closing quote, past escapes. */
function stringEnd(css: string, start: number): number {
  const quote = css[start]
  for (let index = start + 1; index < css.length; index++) {
    if (css[index] === '\\') index++
    else if (css[index] === quote) return index
  }
  return css.length
}

/**
 * The top-level rules of a stylesheet, in order: each style rule, at-rule block or at-rule statement, and each
 * preserved comment (`/*! … *\/`, a licence). Strings, escapes and other comments are stepped over.
 */
export function topLevelRules(css: string): string[] {
  const rules: string[] = []
  let depth = 0
  let start = 0
  for (let index = 0; index < css.length; index++) {
    const char = css[index]
    if (char === '\\') {
      index++
    } else if (char === '"' || char === '\'') {
      index = stringEnd(css, index)
    } else if (char === '/' && css[index + 1] === '*') {
      const close = css.indexOf('*/', index + 2)
      const end = close === -1 ? css.length : close + 2
      if (depth === 0 && !css.slice(start, index).trim()) {
        const comment = css.slice(index, end)
        if (comment.startsWith('/*!')) rules.push(comment)
        start = end
      }
      index = end - 1
    } else if (char === '{') {
      depth++
    } else if (char === '}') {
      depth = Math.max(0, depth - 1)
      if (depth === 0) {
        rules.push(css.slice(start, index + 1).trim())
        start = index + 1
      }
    } else if (char === ';' && depth === 0) {
      rules.push(css.slice(start, index + 1).trim())
      start = index + 1
    }
  }
  const rest = css.slice(start).trim()
  if (rest) rules.push(rest)
  return rules.filter(Boolean)
}

/** At-rules whose contents are style rules, scoped with them. */
const GROUPING_AT_RULES = new Set(['media', 'supports', 'container', 'layer', 'starting-style'])
/** Global at-rules named by their prelude, allowed with the plugin's prefix (dashed: `--<plugin>-`). */
const NAMED_AT_RULES: Record<string, 'name' | 'dashed'> = { 'keyframes': 'name', 'counter-style': 'name', 'property': 'dashed', 'font-palette-values': 'dashed', 'position-try': 'dashed' }

/** An at-rule's name, lowercased and without a vendor prefix (`@-webkit-keyframes x{…}` → `keyframes`). */
function atRuleName(rule: string): string {
  return /^@(?:-[a-z]+-)?([a-z-]+)/i.exec(rule)?.[1]?.toLowerCase() ?? ''
}

/** A rule's block contents, or undefined for a statement. */
function blockOf(rule: string): string | undefined {
  const open = rule.indexOf('{')
  return open === -1 ? undefined : rule.slice(open + 1, rule.endsWith('}') ? -1 : undefined)
}

/** A rule's prelude: what comes before its block, or the statement without its `;`. */
function preludeOf(rule: string): string {
  const open = rule.indexOf('{')
  return (open === -1 ? rule.replace(/;$/, '') : rule.slice(0, open)).trim()
}

/** Every at-rule in a minified stylesheet, at any depth (inside style rules and at-rule blocks too). */
function atRules(css: string): string[] {
  const found: string[] = []
  for (const rule of topLevelRules(css)) {
    if (rule.startsWith('@')) found.push(rule)
    const block = blockOf(rule)
    if (block) found.push(...atRules(block))
  }
  return found
}

/** `@scope` and `@import`, refused in the whole stylesheet: they would reach past the plugin's root. */
function escapeProblems(css: string, plugin: string): string[] {
  const problems: string[] = []
  for (const rule of atRules(css)) {
    const name = atRuleName(rule)
    if (name === 'scope') problems.push(`plugin "${plugin}": its admin stylesheet has an @scope rule (${preludeOf(rule)}), which would apply outside the plugin's own markup; use ordinary selectors, which are scoped to the plugin for you`)
    if (name === 'import') problems.push(`plugin "${plugin}": its admin stylesheet has an @import (${preludeOf(rule)}), which would load a stylesheet that applies to the whole admin; import the CSS file from a page's script, so it is bundled and scoped, or copy it in`)
  }
  return problems
}

/** Unquoted: `"Inter Var"` → `Inter Var`. */
const unquote = (text: string) => text.trim().replace(/^(["'])(.*)\1$/, '$2')

/**
 * What the plugin wrote or bundles (its `<style>` blocks, the CSS its pages import), minified, may only define global
 * names with its own prefix, and has no other global at-rule (see above). Each problem names the plugin and the rule.
 */
export function ownStylesheetProblems(css: string, plugin: string): string[] {
  pluginRootSelector(plugin)
  const problems = escapeProblems(css, plugin)
  const prefix = `${plugin}-`
  for (const rule of atRules(css)) {
    const name = atRuleName(rule)
    if (name === 'scope' || name === 'import' || GROUPING_AT_RULES.has(name)) continue
    if (name === 'font-face') {
      // Every font-family in the block: a browser takes the last one, so a prefixed first one proves nothing.
      const families = [...(blockOf(rule) ?? '').matchAll(/(?:^|;)\s*font-family\s*:([^;]*)/gi)].map(match => unquote(match[1]!))
      if (!families.length) families.push('')
      for (const family of families) {
        if (!family.toLowerCase().startsWith(prefix)) problems.push(`plugin "${plugin}": its admin stylesheet defines the font family "${family}" (@font-face), which applies to the whole admin; a family it defines must start with "${prefix}"`)
      }
    } else if (NAMED_AT_RULES[name]) {
      const wanted = NAMED_AT_RULES[name] === 'dashed' ? `--${prefix}` : prefix
      const defined = unquote(preludeOf(rule).replace(/^@\S+/, ''))
      if (!defined.startsWith(wanted)) problems.push(`plugin "${plugin}": its admin stylesheet defines @${name} ${defined}, which applies to the whole admin; a name it defines must start with "${wanted}"`)
    } else {
      problems.push(`plugin "${plugin}": its admin stylesheet has an @${name} rule, which applies to the whole admin and is not allowed in a plugin's stylesheet`)
    }
  }
  return problems
}

/**
 * `css` (what the plugin wrote or bundles) and Tailwind's output for its classes (`options.tailwind`), with every
 * style rule under the plugin's root (`pluginRootSelector`), minified; see above. Throws, naming the plugin, when `css`
 * defines a global name without the plugin's prefix or another global at-rule, or either has `@scope` or `@import`.
 */
export function scopeStylesheet(css: string, plugin: string, options: { tailwind?: string } = {}): string {
  const root = pluginRootSelector(plugin)
  const own = optimize(css, { minify: true }).code
  const tailwind = options.tailwind ? optimize(options.tailwind, { minify: true }).code : ''
  const problems = [...escapeProblems(tailwind, plugin), ...ownStylesheetProblems(own, plugin)]
  if (problems.length) throw new Error(`The admin stylesheet of plugin "${plugin}" cannot be built:\n- ${problems.join('\n- ')}`)
  const kept: string[] = []
  const scoped: string[] = []
  for (const rule of topLevelRules(optimize(`${tailwind}\n${own}`, { minify: true }).code)) {
    if (rule.startsWith('/*') || GLOBAL_AT_RULE.test(rule) || LAYER_STATEMENT.test(rule)) kept.push(rule)
    else scoped.push(rule)
  }
  // Nested under the root, then flattened (`:where(…) .flex`, `@media (…){:where(…) .md\:block{…}}`).
  return optimize(`${kept.join('')}${scoped.length ? `${root}{${scoped.join('')}}` : ''}`, { minify: true }).code
}
