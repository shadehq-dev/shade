/*
 * The namespace rule for what a plugin registers (cleanup step 6), one rule checked in one place:
 * - Identifiers that other code names (actions in `can()`, block types in page content, data sources, collection
 *   slugs in URLs, tables in SQL, MCP tools) are written in full by the plugin and checked: `<name>.…`
 *   (actions, block types, data sources), `<name>-…` (collection slugs) or `<snake_name>_…` (tables, MCP tools).
 * - Keys only SHADE itself uses (schedules, retention kinds, personal data sources, consent categories) are written short
 *   (`orders`) and registered as `<name>.<key>` (`commerce.orders`).
 */

export type NameForm = 'dot' | 'dash' | 'snake'

/** The plugin name as a prefix of table and MCP tool names: `my-shop` → `my_shop`. */
export const snakeName = (plugin: string): string => plugin.replaceAll('-', '_')

const prefixOf = (plugin: string, form: NameForm) => (form === 'dot' ? `${plugin}.` : form === 'dash' ? `${plugin}-` : `${snakeName(plugin)}_`)

/** Whether `id` is in the plugin's namespace, in the form its kind uses. */
export function inNamespace(plugin: string, id: string, form: NameForm): boolean {
  const prefix = prefixOf(plugin, form)
  return id.startsWith(prefix) && id.length > prefix.length
}

/** The problem with an identifier outside the plugin's namespace, or null. `what` names it: `block type "x"`. */
export function namespaceProblem(plugin: string, what: string, id: string, form: NameForm): string | null {
  return inNamespace(plugin, id, form) ? null : `${what} "${id}" must start with "${prefixOf(plugin, form)}"`
}

/** A short key as written in a manifest: lowercase letters, digits and dashes, no prefix of its own. */
export const isShortKey = (key: string): boolean => /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(key)

/** The problem with a short key, or null. `what` names it: `retention kind "x"`. */
export function shortKeyProblem(what: string, key: string): string | null {
  return isShortKey(key) ? null : `${what} "${key}" must be a short key (lowercase letters, digits and dashes), without the plugin's name`
}

/**
 * Keys a plugin declares twice, as problems (`block type "x" is declared twice`): the registries refuse a repeat, and
 * finding it while validating keeps a load all or nothing.
 */
export function repeatProblems(what: string, keys: readonly string[]): string[] {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const key of keys) (seen.has(key) ? twice : seen).add(key)
  return [...twice].map(key => `${what} "${key}" is declared twice`)
}

/** The registered name of a short key: `<plugin>.<key>`. */
export const pluginKey = (plugin: string, key: string): string => `${plugin}.${key}`
