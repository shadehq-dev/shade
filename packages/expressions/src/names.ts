/*
 * The names an expression may use: the roots it reads from (`entry`, `product`), the fields it reads (`title`) and the
 * functions it calls (`formatDate`). Each is a plain identifier, and none may be a name that would reach an object's
 * prototype or a JavaScript keyword, so a name can stand in compiled template code without escaping and a lookup by
 * it never finds something the data didn't hold itself.
 */

/** An identifier as expressions write it: a letter or `_`, then letters, digits or `_`. At most 64 characters. */
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

/**
 * The members every object has from `Object.prototype` (`constructor`, `__proto__`, `toString`, `hasOwnProperty`…),
 * and `prototype`. A field or root by one of these names would read the prototype's member where the data has none,
 * so the AST refuses them everywhere, and every lookup reads own properties all the same.
 */
export const FORBIDDEN_NAMES: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])

/** The formula bar's words: never a root. */
export const KEYWORDS: ReadonlySet<string> = new Set(['true', 'false', 'null'])

/**
 * JavaScript's reserved words and the globals a template could mistake for data. A root (an Each's item name) by one
 * of these could not stand in compiled template code (`fx_.get(new, 'x')`), so the tree refuses them as item names
 * and `compileExpression` refuses them as roots.
 */
export const JS_RESERVED: ReadonlySet<string> = new Set([
  'arguments', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
  'else', 'enum', 'eval', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'implements', 'import', 'in',
  'instanceof', 'interface', 'let', 'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'static',
  'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while', 'with', 'yield',
  'globalThis', 'window', 'self', 'document', 'Function', 'Object', 'Reflect', 'Proxy', 'NaN', 'Infinity'
])

/** Why `name` can't be a field or root name, or null. */
export function nameProblem(name: unknown, what: 'root' | 'field' | 'function'): string | null {
  if (typeof name !== 'string' || !IDENTIFIER.test(name)) return `A ${what} name is a letter or _, then letters, digits or _ (at most 64)`
  if (FORBIDDEN_NAMES.has(name)) return `${name} is reserved: it would reach an object's prototype`
  if (what === 'root' && KEYWORDS.has(name)) return `${name} is a word of the formula language, not a name`
  return null
}
