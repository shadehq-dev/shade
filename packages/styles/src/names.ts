/*
 * The names styles use. Each is a narrow pattern, so it can stand in a CSS selector, a custom property name or a
 * media query without escaping (a class id that starts with a digit is the one exception, escaped by `classSelector`),
 * and as a key in a record without reaching the prototype.
 */

/**
 * The members every object has from `Object.prototype` (`constructor`, `toString`, `__proto__`…), and `prototype`.
 * A style's records are keyed by names (classes by id, local styles by node id, declarations by property); none of
 * them may be one of these, and code reading those records uses `Object.hasOwn` all the same. The same list as
 * `@shadecms/tree`'s, kept here so this package has no dependencies.
 */
export const OBJECT_MEMBERS: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])

/** Whether `name` is one of `OBJECT_MEMBERS`. */
export const isObjectMember = (name: string): boolean => OBJECT_MEMBERS.has(name)

/** A style class's id, as an element's `classes` in the tree name it (`@shadecms/tree`'s `ClassId`): 1–64 url-safe characters. */
export const CLASS_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A node's id, as the tree writes it (`@shadecms/tree`'s `NodeId`). Local styles are keyed by it. */
export const NODE_ID = /^[A-Za-z0-9_-]{1,64}$/
/**
 * A variable's name, which is its custom property's name without the dashes (`color-primary` is `--color-primary`):
 * lowercase letters, digits and dashes, starting with a letter.
 */
export const VARIABLE_NAME = /^[a-z][a-z0-9-]{0,63}$/
/** The id of a breakpoint, a container query, a variable collection or a mode: `tablet`, `card-wide`, `dark`. */
export const KEY = /^[a-z][a-z0-9-]{0,31}$/

/** Whether `value` is a string matching `pattern` and not an `Object.prototype` member. */
export function isName(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value) && !isObjectMember(value)
}

/** `record[key]` when `record` has it as its own key, so a name never reads the prototype. */
export function own<T>(record: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined
}
