import { optimize } from '@tailwindcss/node'
import { PLUGIN_ROOT_ATTRIBUTE } from '../../features/plugin-manager/shared/admin-host'

/*
 * A package's stylesheet, scoped to the plugin's own markup (decision 0056). The admin links it into every screen
 * once it starts, so a rule that matched anywhere could change the admin's own screens: a package's `w-full`, coming
 * after the admin's stylesheet, beat the admin's `lg:w-[35rem]` on the page editor; a `<style>` block's `body` or
 * `.card` rule would restyle every screen. So every style rule of the stylesheet (its Tailwind classes, its pages'
 * `<style>` blocks, the CSS of what it bundles) is put under `:where([data-shade-plugin="<name>"])`, the element
 * around the plugin's pages, widgets, panels, settings sections and overlays (PluginScope in the admin):
 * - outside the plugin's markup no rule of it ever matches;
 * - inside it, its rules keep their own specificity (`:where` adds none) and come after the admin's, in the same
 *   layers: its Tailwind classes in the admin's `utilities` layer, so `hidden md:block` and `flex-col md:flex-row`
 *   work as in any Tailwind project, whatever classes the admin happens to have.
 * At-rules that select nothing (`@keyframes`, `@font-face`, `@property`, `@layer a, b;`, …) stay as they are. A
 * selector naming what is outside the plugin's markup (`html`, `:root`, `body`, `.dark .card`) no longer matches:
 * dark mode is Tailwind's `dark:` variant. This keeps mistakes out of the admin's screens, not a hostile plugin: its
 * code runs in the admin with full access (0056, "What this is not").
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

/** `css` with every style rule under the plugin's root (`pluginRootSelector`), minified; see above. */
export function scopeStylesheet(css: string, plugin: string): string {
  const root = pluginRootSelector(plugin)
  const kept: string[] = []
  const scoped: string[] = []
  for (const rule of topLevelRules(optimize(css, { minify: true }).code)) {
    if (rule.startsWith('/*') || GLOBAL_AT_RULE.test(rule) || LAYER_STATEMENT.test(rule)) kept.push(rule)
    else scoped.push(rule)
  }
  // Nested under the root, then flattened (`:where(…) .flex`, `@media (…){:where(…) .md\:block{…}}`).
  return optimize(`${kept.join('')}${scoped.length ? `${root}{${scoped.join('')}}` : ''}`, { minify: true }).code
}
