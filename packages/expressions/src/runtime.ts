import { LIMITS } from './ast.ts'
import { ISO_DATE, ISO_DATE_TIME, readDay, readMoment } from './dates.ts'
import { ExpressionError } from './errors.ts'
import { findFunction, type RunContext } from './functions.ts'
import { LINK_SCHEMES, NEVER_SCHEMES, SCHEME_NAME, urlProblem } from './urls.ts'
import { kindOf, plain, readKey } from './values.ts'

/*
 * The runtime: what every operator and call does to values. The interpreter (evaluate.ts) and the code the compilers
 * write (compile.ts) both call these same functions, so an expression means one thing whether a server renders it or
 * a client island runs it in the browser. Nothing here converts silently: `&&` takes on/off values only, `+` adds
 * numbers or joins texts but never a text and a number, nothing where a value is needed is an error.
 */

/** What a runtime needs to know of the page. */
export interface RuntimeContext {
  /** The page's language, as a BCP 47 tag: `nl`, `en-GB`. */
  locale: string
  /** The site's time zone for dates with a time (default UTC). Dates without one are shown as they are. */
  timeZone?: string
  /** The site's own texts in this language, by key, for `translate`. */
  translations?: Readonly<Record<string, string>>
}

/** The runtime's functions, as compiled code calls them (`fx_.path('entry', entry, 'title')`). */
export interface Runtime {
  /** A root's value and the fields read from it. */
  path: (name: string, root: unknown, ...keys: string[]) => unknown
  /** Fields read from a computed value. */
  get: (value: unknown, ...keys: string[]) => unknown
  /** An on/off value, for `&&`, `||`, `!` and a ternary's test. */
  test: (value: unknown) => boolean
  eq: (a: unknown, b: unknown) => boolean
  ne: (a: unknown, b: unknown) => boolean
  lt: (a: unknown, b: unknown) => boolean
  le: (a: unknown, b: unknown) => boolean
  gt: (a: unknown, b: unknown) => boolean
  ge: (a: unknown, b: unknown) => boolean
  add: (a: unknown, b: unknown) => number | string
  sub: (a: unknown, b: unknown) => number
  mul: (a: unknown, b: unknown) => number
  div: (a: unknown, b: unknown) => number
  mod: (a: unknown, b: unknown) => number
  neg: (a: unknown) => number
  /** One of the approved functions. */
  call: (name: string, ...args: unknown[]) => unknown
  /**
   * A value that stands where a URL goes (an `href`, a `src`, `navigate`'s target), checked against the scheme
   * allow-list `schemes` (default the links' `LINK_SCHEMES`) with the rules of `urlProblem`: the URL, trimmed, or null
   * for nothing (the attribute is left out). Anything else throws `ExpressionError` (`url`, `type`): never a
   * `javascript:` link, whatever the data or the visitor typed. `compileTemplate` wraps URL attributes in it; the
   * interpreter's callers (B4's renderers and the islands' runtime) call it on what a URL place gets.
   */
  url: (value: unknown, schemes?: readonly string[]) => string | null
}

const SCALARS = new Set(['string', 'number', 'boolean'])

function scalar(value: unknown, operator: string): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (SCALARS.has(typeof value)) return value as string | number | boolean
  throw new ExpressionError('type', `${operator} compares text, numbers, dates or on/off values, not ${kindOf(value)}`)
}

/** What a text names as a number of milliseconds: a moment, or a day as its midnight UTC. Null when it names neither. */
function when(text: string): number | null | undefined {
  if (ISO_DATE_TIME.test(text)) return readMoment(text)
  if (ISO_DATE.test(text)) return readDay(text)
  return undefined
}

/**
 * Two texts as their moments when at least one looks like a date with a time and both look like a date (a day is
 * its midnight UTC; `2026-10-18T10:00+02:00` is `2026-10-18T08:00Z`), or null otherwise: two days compare as text,
 * which is the same order. One that looks like a date but isn't a real one (a month 13, a 99:99) is an error, never
 * compared some other way.
 */
function moments(a: string, b: string, operator: string): [number, number] | null {
  if (!ISO_DATE_TIME.test(a) && !ISO_DATE_TIME.test(b)) return null
  const x = when(a)
  const y = when(b)
  if (x === undefined || y === undefined) return null
  if (x === null || y === null) {
    const bad = x === null ? a : b
    throw new ExpressionError('type', `${operator} compares dates with a time, and "${bad.slice(0, 40)}" is not a real date${ISO_DATE_TIME.test(bad) ? ' and time' : ''}`)
  }
  return [x, y]
}

/**
 * Whether two values are the same: scalars by value, and two dates with a time by moment, as `<=` and `>=` compare
 * them, so `a == b` is exactly `a <= b && a >= b`.
 */
function same(a: unknown, b: unknown, operator: string): boolean {
  const x = scalar(a, operator)
  const y = scalar(b, operator)
  if (typeof x === 'string' && typeof y === 'string') {
    const both = moments(x, y, operator)
    if (both) return both[0] === both[1]
  }
  return x === y
}

/** -1, 0 or 1: numbers by value, texts by character, dates with a time by moment (whatever their offset). */
function order(a: unknown, b: unknown, operator: string): number {
  if (a === null || a === undefined || b === null || b === undefined) throw new ExpressionError('empty', `${operator} needs two values, not nothing`)
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'string' && typeof b === 'string') {
    const [x, y] = moments(a, b, operator) ?? [a, b]
    return x < y ? -1 : x > y ? 1 : 0
  }
  throw new ExpressionError('type', `${operator} compares two numbers, two texts or two dates, not ${kindOf(a)} and ${kindOf(b)}`)
}

function numbers(a: unknown, b: unknown, operator: string): [number, number] {
  for (const value of [a, b]) {
    if (value === null || value === undefined) throw new ExpressionError('empty', `${operator} needs two numbers, not nothing`)
    if (typeof value !== 'number') throw new ExpressionError('type', `${operator} needs two numbers, not ${kindOf(a)} and ${kindOf(b)}`)
  }
  return [a as number, b as number]
}

/** A computed number: finite, and 0 for -0. */
function finite(value: number, operator: string): number {
  if (!Number.isFinite(value)) throw new ExpressionError('range', `${operator} gives a number out of range`)
  return Object.is(value, -0) ? 0 : value
}

function test(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  throw new ExpressionError(value === null || value === undefined ? 'empty' : 'type', `An on/off value (true or false) is needed here, not ${kindOf(value)}`)
}

function get(value: unknown, keys: readonly string[], what: string): unknown {
  let current = plain(value, what)
  let name = what
  for (const key of keys) {
    if (typeof key !== 'string') throw new ExpressionError('structure', 'A field name is text')
    current = readKey(current, key, name)
    name = `${name}.${key}`
  }
  return current
}

/** A runtime for one page in one language. Throws `ExpressionError` (`context`) for a locale or time zone that doesn't exist. */
export function createRuntime(context: RuntimeContext): Runtime {
  let locale: string
  const timeZone = context.timeZone ?? 'UTC'
  try {
    locale = Intl.getCanonicalLocales(context.locale)[0] ?? 'en'
    new Intl.DateTimeFormat(locale, { timeZone })
  } catch {
    throw new ExpressionError('context', `"${String(context.locale)}" with time zone "${timeZone}" is not a locale and time zone this runtime knows`)
  }
  const formatters = new Map<string, unknown>()
  const run: RunContext = {
    locale,
    timeZone,
    translations: context.translations ?? {},
    formatter: <T>(key: string, make: () => T): T => {
      if (!formatters.has(key)) formatters.set(key, make())
      return formatters.get(key) as T
    }
  }

  const runtime: Runtime = {
    path: (name, root, ...keys) => {
      if (root === undefined) throw new ExpressionError('unknown-name', `${name} is not available here`)
      return get(root, keys, name)
    },
    get: (value, ...keys) => get(value, keys, 'the value'),
    test,
    eq: (a, b) => same(a, b, '=='),
    ne: (a, b) => !same(a, b, '!='),
    lt: (a, b) => order(a, b, '<') < 0,
    le: (a, b) => order(a, b, '<=') <= 0,
    gt: (a, b) => order(a, b, '>') > 0,
    ge: (a, b) => order(a, b, '>=') >= 0,
    add: (a, b) => {
      if (typeof a === 'string' && typeof b === 'string') {
        if (a.length + b.length > LIMITS.result) throw new ExpressionError('range', `+ gives a text longer than ${LIMITS.result} characters`)
        return a + b
      }
      if (typeof a === 'number' && typeof b === 'number') return finite(a + b, '+')
      if (a === null || a === undefined || b === null || b === undefined) throw new ExpressionError('empty', '+ needs two values, not nothing')
      throw new ExpressionError('type', `+ adds two numbers or joins two texts, not ${kindOf(a)} and ${kindOf(b)} (format a number with formatNumber first)`)
    },
    sub: (a, b) => {
      const [x, y] = numbers(a, b, '-')
      return finite(x - y, '-')
    },
    mul: (a, b) => {
      const [x, y] = numbers(a, b, '*')
      return finite(x * y, '*')
    },
    div: (a, b) => {
      const [x, y] = numbers(a, b, '/')
      if (y === 0) throw new ExpressionError('range', 'Division by zero')
      return finite(x / y, '/')
    },
    mod: (a, b) => {
      const [x, y] = numbers(a, b, '%')
      if (y === 0) throw new ExpressionError('range', 'Remainder of a division by zero')
      return finite(x % y, '%')
    },
    neg: (a) => {
      const [x] = numbers(a, 0, '-')
      return finite(-x, '-')
    },
    call: (name, ...args) => {
      const fn = typeof name === 'string' ? findFunction(name) : undefined
      if (!fn) throw new ExpressionError('unknown-function', `${String(name).slice(0, 64)} is not an approved function`)
      // The checker refused a wrong count when the expression was saved; data and hand-written code are checked again.
      const [least, most] = fn.arity
      if (args.length < least || args.length > most) throw new ExpressionError('arguments', `${fn.signature} takes ${least === most ? least : `${least} to ${most}`} argument${most === 1 ? '' : 's'}, not ${args.length}`)
      const values = args.map((arg, index) => plain(arg, `${fn.name}'s argument ${index + 1}`))
      return plain(fn.run(values, run), `${fn.name}'s result`)
    },
    url: (value, schemes = LINK_SCHEMES) => {
      if (!Array.isArray(schemes) || schemes.some(scheme => typeof scheme !== 'string' || !SCHEME_NAME.test(scheme) || NEVER_SCHEMES.has(scheme))) {
        throw new ExpressionError('structure', 'The schemes of a URL are a list of allowed schemes such as https')
      }
      if (value === null || value === undefined) return null
      if (typeof value !== 'string') throw new ExpressionError('type', `A URL is needed here, not ${kindOf(value)}`)
      const url = value.trim()
      const problem = urlProblem(url, schemes)
      if (problem) throw new ExpressionError('url', problem)
      return url
    }
  }
  // Frozen without a prototype: compiled code can call these and reach nothing else.
  return Object.freeze(Object.assign(Object.create(null) as Runtime, runtime))
}
