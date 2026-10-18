import { LIMITS } from './ast'
import { ExpressionError } from './errors'
import { findFunction, type RunContext } from './functions'
import { kindOf, plain, readKey } from './values'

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
}

const SCALARS = new Set(['string', 'number', 'boolean'])

function scalar(value: unknown, operator: string): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (SCALARS.has(typeof value)) return value as string | number | boolean
  throw new ExpressionError('type', `${operator} compares text, numbers, dates or on/off values, not ${kindOf(value)}`)
}

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?$/
const moment = (value: string) => Date.parse(/Z|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}Z`)

/** -1, 0 or 1: numbers by value, texts by character, dates with a time by moment (whatever their offset). */
function order(a: unknown, b: unknown, operator: string): number {
  if (a === null || a === undefined || b === null || b === undefined) throw new ExpressionError('empty', `${operator} needs two values, not nothing`)
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'string' && typeof b === 'string') {
    const [x, y] = DATE_TIME.test(a) && DATE_TIME.test(b) ? [moment(a), moment(b)] : [a, b]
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
    eq: (a, b) => scalar(a, '==') === scalar(b, '=='),
    ne: (a, b) => scalar(a, '!=') !== scalar(b, '!='),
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
      const values = args.map((arg, index) => plain(arg, `${fn.name}'s argument ${index + 1}`))
      return plain(fn.run(values, run), `${fn.name}'s result`)
    }
  }
  // Frozen without a prototype: compiled code can call these and reach nothing else.
  return Object.freeze(Object.assign(Object.create(null) as Runtime, runtime))
}
