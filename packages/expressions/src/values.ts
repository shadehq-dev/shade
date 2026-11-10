import { ExpressionError } from './errors.ts'
import { FORBIDDEN_NAMES } from './names.ts'

/*
 * The values an expression reads and gives are plain data: what JSON holds (text, finite numbers, on/off, null,
 * lists, records). Everything else (a function, a class instance, a Date, a Map, an object with its own prototype) is
 * refused when it is read, so data can never hand the interpreter something to call or a prototype to walk.
 * Reactive state works: Vue's and Svelte's proxies have the prototype of the plain object they wrap.
 */

export type PlainValue = string | number | boolean | null | PlainValue[] | { [key: string]: PlainValue }

/** Whether `value` is a record: an object whose prototype is `Object.prototype` or null. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** `value` checked as plain data at this level (not its insides, which are checked when read); undefined is null. */
export function plain(value: unknown, what: string): unknown {
  if (value === undefined || value === null) return null
  switch (typeof value) {
    case 'string':
    case 'boolean': return value
    case 'number':
      if (!Number.isFinite(value)) throw new ExpressionError('range', `${what} is not a finite number`)
      return value
    case 'object':
      if (Array.isArray(value) || isRecord(value)) return value
      throw new ExpressionError('data', `${what} is not plain data`)
    default:
      throw new ExpressionError('data', `${what} is not plain data`)
  }
}

/**
 * Reads `key` from `value`: an own property of a record only, never the prototype's, never a reserved name. Nothing
 * (null) gives nothing, so `visitor.address.city` is empty when the visitor has no address; a missing field is empty
 * too. Reading a field of anything but a record is an error.
 */
export function readKey(value: unknown, key: string, what: string): unknown {
  if (FORBIDDEN_NAMES.has(key)) throw new ExpressionError('structure', `${key} is reserved`)
  if (value === null || value === undefined) return null
  if (!isRecord(value)) throw new ExpressionError('type', `${what} is ${kindOf(value)}, which has no field ${key}`)
  return Object.hasOwn(value, key) ? plain(value[key], `${what}.${key}`) : null
}

/** A value's kind in plain English, for messages. */
export function kindOf(value: unknown): string {
  if (value === null || value === undefined) return 'nothing'
  if (Array.isArray(value)) return 'a list'
  switch (typeof value) {
    case 'string': return 'text'
    case 'number': return 'a number'
    case 'boolean': return 'on/off'
    case 'object': return isRecord(value) ? 'a record' : 'not plain data'
    default: return 'not plain data'
  }
}
