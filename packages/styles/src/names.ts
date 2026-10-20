/*
 * The names styles use. Each is a narrow pattern, so it can stand in a CSS selector, a custom property name or a
 * media query without escaping (a class id that starts with a digit is the one exception, escaped by `classSelector`),
 * and as a key in a record without reaching the prototype.
 */

/**
 * The members every object has from `Object.prototype` (`constructor`, `toString`, `__proto__`…), and `prototype`.
 * A style's records are keyed by names (classes by id, local styles by node id, declarations by property); none of
 * them may be one of these, and code reading those records uses `Object.hasOwn` all the same. The same list as
 * `@shadestack/tree`'s, kept here so this package has no dependencies.
 */
export const OBJECT_MEMBERS: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])

/** Whether `name` is one of `OBJECT_MEMBERS`. */
export const isObjectMember = (name: string): boolean => OBJECT_MEMBERS.has(name)

/** A style class's id, as an element's `classes` in the tree name it (`@shadestack/tree`'s `ClassId`): 1–64 url-safe characters. */
export const CLASS_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A node's id, as the tree writes it (`@shadestack/tree`'s `NodeId`). Local styles are keyed by it, within their tree. */
export const NODE_ID = /^[A-Za-z0-9_-]{1,64}$/
/**
 * A tree's id: the page, component or template the website plugin keeps a node tree for (its record's id). Node ids
 * are only unique within one tree (`@shadestack/tree`'s `duplicate-id`), so local styles are keyed by tree and node.
 */
export const TREE_ID = /^[A-Za-z0-9_-]{1,64}$/
/**
 * A variable's name, which is its custom property's name without the dashes (`color-primary` is `--color-primary`):
 * lowercase letters, digits and dashes, starting with a letter.
 */
export const VARIABLE_NAME = /^[a-z][a-z0-9-]{0,63}$/
/** The id of a breakpoint, a container query, a variable collection or a mode: `tablet`, `card-wide`, `dark`. */
export const KEY = /^[a-z][a-z0-9-]{0,31}$/

/**
 * The prefixes SHADE keeps for itself (decision 0015). Renderers, widgets and the editor (the consent banner's
 * `shade-consent`, the blocks' `shade-hero`, the old site's `site-header` and `site-footer`, an editor overlay) use
 * classes and custom properties under them, so a style class or variable can never restyle or hide them. Compared
 * without regard to case, as a page in quirks mode matches classes.
 */
export const RESERVED_CLASS_PREFIXES = ['shade-', 'site-'] as const
export const RESERVED_VARIABLE_PREFIXES = ['shade-'] as const

/** Whether `name` starts with one of `prefixes`, in any case. */
export const isReserved = (name: string, prefixes: readonly string[]): boolean => prefixes.some(prefix => name.toLowerCase().startsWith(prefix))

/** Whether `value` is a string matching `pattern` and not an `Object.prototype` member. */
export function isName(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value) && !isObjectMember(value)
}

/** `record[key]` when `record` has it as its own key, so a name never reads the prototype. */
export function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}
