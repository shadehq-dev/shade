import { LIMITS, type Expression } from './ast.ts'
import { ISO_DATE, ISO_DATE_TIME, readDay, readMoment } from './dates.ts'
import { ExpressionError } from './errors.ts'
import { describeType, fits, mayBeEmpty, optional, required, t, unify, type ExpressionType, type TypeKind } from './types.ts'
import { isRecord, kindOf } from './values.ts'

/*
 * The approved functions: the only calls an expression can make. Each is pure (no clock, no randomness, no network,
 * no access to the page), takes plain data and gives plain data, and checks its arguments twice: their count and types
 * when the expression is saved (`check`), and their count (`arity`, by the runtime) and values when it runs (`run`),
 * since data can differ from its declared type and compiled code can be written by hand.
 * The registry is a Map, so a name like `constructor` finds nothing.
 */

/** What `run` may use besides its arguments: the page's locale, the site's time zone and translations. */
export interface RunContext {
  locale: string
  timeZone: string
  translations: Readonly<Record<string, string>>
  /** Formatters made once per runtime. */
  formatter: <T>(key: string, make: () => T) => T
}

/** An argument as the checker sees it: its type and the expression that gives it (to read a literal). */
export interface CheckedArgument {
  type: ExpressionType
  node: Expression
}

/** What a call's arguments get wrong: a message, and the argument it concerns. */
export interface ArgumentProblem {
  problem: string
  /** Which argument, from 0; absent for the call as a whole (too many or too few). */
  arg?: number
  code?: 'arguments' | 'type' | 'empty'
}

/** One approved function. */
export interface ExpressionFunction {
  name: string
  group: 'format' | 'text' | 'list' | 'math'
  /** `formatDate(date, style?)`, for the formula bar's autocomplete and the docs. */
  signature: string
  /** What it does, in a sentence. */
  description: string
  /** The fewest and the most arguments it takes, checked again by the runtime when it runs. */
  arity: readonly [number, number]
  /** The result's type for these arguments, or what is wrong with them. */
  check: (args: readonly CheckedArgument[], context: { translations?: ReadonlySet<string> }) => ExpressionType | ArgumentProblem
  /** The result for these values. Throws `ExpressionError` for values it can't take. */
  run: (args: readonly unknown[], context: RunContext) => unknown
}

// Checking arguments.

interface Parameter {
  name: string
  kinds: readonly TypeKind[]
  /** Whether it may be left out (only at the end). */
  optional?: boolean
  /** It must be a literal text, one of these. */
  oneOf?: readonly string[]
}

const ARTICLE: Partial<Record<TypeKind, string>> = { text: 'text', number: 'a number', boolean: 'on/off', date: 'a date', money: 'an amount of money', list: 'a list', url: 'a URL' }
const wants = (kinds: readonly TypeKind[]) => kinds.map(kind => ARTICLE[kind] ?? kind).join(' or ')

/** Arity and types against `parameters`. */
function checkParameters(name: string, parameters: readonly Parameter[], args: readonly CheckedArgument[]): ArgumentProblem | null {
  const least = parameters.filter(parameter => !parameter.optional).length
  if (args.length < least || args.length > parameters.length) {
    const count = least === parameters.length ? `${least}` : `${least} to ${parameters.length}`
    return { problem: `${name} takes ${count} argument${parameters.length === 1 ? '' : 's'} (${parameters.map(parameter => parameter.optional ? `${parameter.name}?` : parameter.name).join(', ')}), not ${args.length}` }
  }
  for (const [index, arg] of args.entries()) {
    const parameter = parameters[index]!
    if (mayBeEmpty(arg.type)) return { arg: index, code: 'empty', problem: `${name}'s ${parameter.name} may be empty here; give a fallback with ??` }
    if (!fits(arg.type, { kinds: parameter.kinds })) return { arg: index, code: 'type', problem: `${name}'s ${parameter.name} must be ${wants(parameter.kinds)}, not ${describeType(arg.type)}${hint(arg.type, parameter.kinds)}` }
    if (parameter.oneOf) {
      const value = arg.node.type === 'literal' ? arg.node.value : undefined
      if (typeof value !== 'string' || !parameter.oneOf.includes(value)) return { arg: index, code: 'arguments', problem: `${name}'s ${parameter.name} is one of ${parameter.oneOf.map(option => `'${option}'`).join(', ')}, written as it is` }
    }
  }
  return null
}

/** A hint for a value that needs formatting before it is text. */
export function hint(actual: ExpressionType, kinds: readonly TypeKind[]): string {
  if (!kinds.includes('text')) return ''
  switch (required(actual).kind) {
    case 'number': return '; format it with formatNumber(…)'
    case 'date': return '; format it with formatDate(…)'
    case 'money': return '; format it with formatMoney(…)'
    default: return ''
  }
}

/** A function whose parameters have fixed types. */
function simple(spec: Omit<ExpressionFunction, 'check' | 'signature' | 'arity'> & { parameters: readonly Parameter[], result: ExpressionType }): ExpressionFunction {
  return {
    name: spec.name,
    group: spec.group,
    description: spec.description,
    arity: [spec.parameters.filter(parameter => !parameter.optional).length, spec.parameters.length],
    signature: `${spec.name}(${spec.parameters.map(parameter => parameter.optional ? `${parameter.name}?` : parameter.name).join(', ')})`,
    check: args => checkParameters(spec.name, spec.parameters, args) ?? spec.result,
    run: spec.run
  }
}

// Reading values at run time: the same rules, on the data itself.

function text(value: unknown, name: string, what: string): string {
  if (typeof value === 'string') return value
  throw new ExpressionError(value === null ? 'empty' : 'type', `${name}'s ${what} must be text, not ${kindOf(value)}`)
}

function number(value: unknown, name: string, what: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  throw new ExpressionError(value === null ? 'empty' : 'type', `${name}'s ${what} must be a number, not ${kindOf(value)}`)
}

function integer(value: unknown, name: string, what: string, min: number, max: number): number {
  const n = number(value, name, what)
  if (!Number.isInteger(n) || n < min || n > max) throw new ExpressionError('range', `${name}'s ${what} must be a whole number from ${min} to ${max}`)
  return n
}

function list(value: unknown, name: string): unknown[] {
  if (Array.isArray(value)) return value
  throw new ExpressionError(value === null ? 'empty' : 'type', `${name} needs a list, not ${kindOf(value)}`)
}

/** Refuses a result of `length` characters that would be longer than `LIMITS.result`, before it is built. */
function withinResult(length: number, name: string): void {
  if (length > LIMITS.result) throw new ExpressionError('range', `${name} gives a text longer than ${LIMITS.result} characters`)
}

/**
 * A result text, within `LIMITS.result`. Every function that can give a longer text than it was given checks it:
 * `replace` and `join`, and `upper` and `lower`, since a case can take more characters (`ß` is `SS`).
 */
function result(value: string, name: string): string {
  withinResult(value.length, name)
  return value
}

/** Characters, not UTF-16 halves: slicing or counting never splits an emoji. */
const characters = (value: string) => Array.from(value)

/** A date value's moment, and whether it has a time. Times without an offset are UTC; see dates.ts. */
export function readDate(value: unknown, name: string): { date: Date, time: boolean } {
  if (typeof value === 'string') {
    const day = ISO_DATE.test(value) ? readDay(value) : null
    if (day !== null) return { date: new Date(day), time: false }
    const moment = ISO_DATE_TIME.test(value) ? readMoment(value) : null
    if (moment !== null) return { date: new Date(moment), time: true }
  }
  throw new ExpressionError(value === null ? 'empty' : 'type', `${name} needs a date (such as 2026-10-18 or 2026-10-18T09:30:00Z), not ${typeof value === 'string' ? `"${value.slice(0, 40)}"` : kindOf(value)}`)
}

const DATE_STYLES = ['short', 'medium', 'long', 'full', 'datetime', 'time'] as const

/**
 * `n` times 10 to the `places`, by moving the decimal point in its text: exact where multiplying isn't. A number
 * written with an exponent already (`1e-7`, `1e+21`) has its exponent raised, never a second one added.
 */
function shift(n: number, places: number): number {
  const [mantissa, exponent = '0'] = String(n).split('e')
  return Number(`${mantissa}e${Number(exponent) + places}`)
}

// The registry.

const listOrText = (args: readonly CheckedArgument[], name: string, index = 0): ArgumentProblem | 'list' | 'text' => {
  const arg = args[index]!
  if (mayBeEmpty(arg.type)) return { arg: index, code: 'empty', problem: `${name}'s value may be empty here; give a fallback with ??` }
  if (arg.type.kind === 'list') return 'list'
  if (arg.type.kind === 'text' || arg.type.kind === 'url') return 'text'
  return { arg: index, code: 'type', problem: `${name} takes a list or text, not ${describeType(arg.type)}` }
}

const arity = (name: string, args: readonly CheckedArgument[], least: number, most: number, shape: string): ArgumentProblem | null =>
  args.length < least || args.length > most ? { problem: `${name} takes ${shape}, not ${args.length} argument${args.length === 1 ? '' : 's'}` } : null

const numberArgs = (name: string, args: readonly CheckedArgument[], from: number): ArgumentProblem | null => {
  for (let index = from; index < args.length; index++) {
    const type = args[index]!.type
    if (mayBeEmpty(type)) return { arg: index, code: 'empty', problem: `${name}'s argument may be empty here; give a fallback with ??` }
    if (type.kind !== 'number') return { arg: index, code: 'type', problem: `${name} takes numbers, not ${describeType(type)}` }
  }
  return null
}

const FUNCTION_LIST: ExpressionFunction[] = [
  // Formatting, per the page's locale.
  simple({
    name: 'formatDate',
    group: 'format',
    description: 'A date as the page\'s language writes it: short, medium (the default), long or full; datetime adds the time, time shows only the time.',
    parameters: [{ name: 'date', kinds: ['date'] }, { name: 'style', kinds: ['text'], optional: true, oneOf: DATE_STYLES }],
    result: t.text,
    run: ([value, style = 'medium'], context) => {
      const { date, time } = readDate(value, 'formatDate')
      if (typeof style !== 'string' || !(DATE_STYLES as readonly string[]).includes(style)) throw new ExpressionError('arguments', `formatDate's style is one of ${DATE_STYLES.join(', ')}`)
      if (style === 'time' && !time) throw new ExpressionError('type', 'formatDate can\'t show the time of a date without one')
      const timeZone = time ? context.timeZone : 'UTC'
      const options: Intl.DateTimeFormatOptions = style === 'time'
        ? { timeStyle: 'short', timeZone }
        : style === 'datetime' ? { dateStyle: 'medium', ...(time ? { timeStyle: 'short' } : {}), timeZone } : { dateStyle: style as 'short', timeZone }
      // Whether the value has a time is in the key: in UTC a day and a date-time share a zone, not a format.
      return context.formatter(`date:${style}:${time ? 'time' : 'day'}:${timeZone}`, () => new Intl.DateTimeFormat(context.locale, options)).format(date)
    }
  }),
  simple({
    name: 'formatNumber',
    group: 'format',
    description: 'A number as the page\'s language writes it (1.234,5 in Dutch), with as many decimals as given.',
    parameters: [{ name: 'number', kinds: ['number'] }, { name: 'decimals', kinds: ['number'], optional: true }],
    result: t.text,
    run: ([value, decimals], context) => {
      const n = number(value, 'formatNumber', 'number')
      const places = decimals === undefined ? undefined : integer(decimals, 'formatNumber', 'decimals', 0, 10)
      const options: Intl.NumberFormatOptions = places === undefined ? {} : { minimumFractionDigits: places, maximumFractionDigits: places }
      return context.formatter(`number:${places ?? ''}`, () => new Intl.NumberFormat(context.locale, options)).format(n)
    }
  }),
  simple({
    name: 'formatMoney',
    group: 'format',
    description: 'An amount of money ({ amount, currency }: minor units and an ISO 4217 code, SHADE\'s money type) as the page\'s language writes it: € 12,50.',
    parameters: [{ name: 'amount', kinds: ['money'] }],
    result: t.text,
    run: ([value], context) => {
      if (!isRecord(value) || !Object.hasOwn(value, 'amount') || !Object.hasOwn(value, 'currency')) {
        throw new ExpressionError(value === null ? 'empty' : 'type', `formatMoney needs an amount of money ({ amount, currency }), not ${kindOf(value)}`)
      }
      const cents = integer(value.amount, 'formatMoney', 'amount', -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
      const currency = value.currency
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw new ExpressionError('type', 'formatMoney needs a currency code such as EUR')
      const format = context.formatter(`money:${currency}`, () => {
        try {
          return new Intl.NumberFormat(context.locale, { style: 'currency', currency })
        } catch {
          throw new ExpressionError('range', `${currency} is not a currency`)
        }
      })
      return format.format(cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
    }
  }),
  {
    name: 'translate',
    group: 'format',
    signature: 'translate(key)',
    arity: [1, 1],
    description: 'The site\'s own text for a key, in the page\'s language.',
    check: (args, context) => {
      const problem = checkParameters('translate', [{ name: 'key', kinds: ['text'] }], args)
      if (problem) return problem
      const key = args[0]!.node.type === 'literal' ? args[0]!.node.value : undefined
      if (typeof key !== 'string') return { arg: 0, code: 'arguments', problem: 'translate\'s key is written as it is, such as translate(\'cart.empty\')' }
      if (!context.translations) return { arg: 0, code: 'arguments', problem: 'Translations cannot be checked here: no translation keys were given' }
      if (!context.translations.has(key)) return { arg: 0, code: 'arguments', problem: `The site has no translation ${key}` }
      return t.text
    },
    run: ([key], context) => {
      const name = text(key, 'translate', 'key')
      if (!Object.hasOwn(context.translations, name)) throw new ExpressionError('translation', `There is no translation ${name} in ${context.locale}`)
      return text(context.translations[name], 'translate', 'translation')
    }
  },

  // Text.
  simple({ name: 'lower', group: 'text', description: 'The text in lowercase.', parameters: [{ name: 'text', kinds: ['text', 'url'] }], result: t.text, run: ([value], context) => result(text(value, 'lower', 'text').toLocaleLowerCase(context.locale), 'lower') }),
  simple({ name: 'upper', group: 'text', description: 'The text in uppercase.', parameters: [{ name: 'text', kinds: ['text', 'url'] }], result: t.text, run: ([value], context) => result(text(value, 'upper', 'text').toLocaleUpperCase(context.locale), 'upper') }),
  simple({ name: 'trim', group: 'text', description: 'The text without spaces at its start and end.', parameters: [{ name: 'text', kinds: ['text', 'url'] }], result: t.text, run: ([value]) => text(value, 'trim', 'text').trim() }),
  simple({
    name: 'startsWith',
    group: 'text',
    description: 'Whether the text starts with the other.',
    parameters: [{ name: 'text', kinds: ['text', 'url'] }, { name: 'start', kinds: ['text', 'url'] }],
    result: t.boolean,
    run: ([value, start]) => text(value, 'startsWith', 'text').startsWith(text(start, 'startsWith', 'start'))
  }),
  simple({
    name: 'replace',
    group: 'text',
    description: 'The text with every occurrence of one text replaced by another (plain text, not a pattern).',
    parameters: [{ name: 'text', kinds: ['text', 'url'] }, { name: 'search', kinds: ['text', 'url'] }, { name: 'replacement', kinds: ['text', 'url'] }],
    result: t.text,
    run: ([value, search, replacement]) => {
      const find = text(search, 'replace', 'search')
      if (!find) throw new ExpressionError('range', 'replace needs a text to search for')
      // split and join: no pattern, and no `$&`-style replacement codes.
      const source = text(value, 'replace', 'text')
      const by = text(replacement, 'replace', 'replacement')
      const parts = source.split(find)
      withinResult(source.length + (parts.length - 1) * (by.length - find.length), 'replace')
      return parts.join(by)
    }
  }),

  // Lists (and text, where both make sense).
  {
    name: 'length',
    group: 'list',
    signature: 'length(listOrText)',
    arity: [1, 1],
    description: 'How many items a list has, or characters a text.',
    check: (args) => {
      const problem = arity('length', args, 1, 1, 'a list or a text')
      if (problem) return problem
      const kind = listOrText(args, 'length')
      return typeof kind === 'string' ? t.number : kind
    },
    run: ([value]) => typeof value === 'string' ? characters(value).length : list(value, 'length').length
  },
  {
    name: 'isEmpty',
    group: 'list',
    signature: 'isEmpty(value)',
    arity: [1, 1],
    description: 'Whether a list has no items, a text no characters, or a value (an image, a link, rich text) is nothing.',
    check: (args) => {
      const problem = arity('isEmpty', args, 1, 1, 'a list, a text, an image, a link or rich text')
      if (problem) return problem
      const type = args[0]!.type
      if (type.kind === 'null') return t.boolean
      const kind = required(type).kind
      return ['list', 'text', 'url', 'image', 'link', 'richtext'].includes(kind) ? t.boolean : { arg: 0, code: 'type', problem: `isEmpty takes a list, a text, an image, a link or rich text, not ${describeType(type)}` }
    },
    run: ([value]) => {
      if (value === null) return true
      if (typeof value === 'string') return value.length === 0
      // An image, a link or rich text that is there.
      if (typeof value === 'object' && !Array.isArray(value)) return false
      return list(value, 'isEmpty').length === 0
    }
  },
  ...(['first', 'last'] as const).map((name): ExpressionFunction => ({
    name,
    group: 'list',
    signature: `${name}(list)`,
    arity: [1, 1],
    description: `The ${name} item of a list, or nothing when it is empty.`,
    check: (args) => {
      const problem = arity(name, args, 1, 1, 'a list')
      if (problem) return problem
      const type = args[0]!.type
      if (mayBeEmpty(type)) return { arg: 0, code: 'empty', problem: `${name}'s list may be empty here; give a fallback with ??` }
      return type.kind === 'list' ? optional(type.item) : { arg: 0, code: 'type', problem: `${name} takes a list, not ${describeType(type)}` }
    },
    run: ([value]) => {
      const items = list(value, name)
      return (name === 'first' ? items[0] : items.at(-1)) ?? null
    }
  })),
  {
    name: 'slice',
    group: 'list',
    signature: 'slice(listOrText, start, end?)',
    arity: [2, 3],
    description: 'Part of a list or a text, from start up to (not including) end; negative counts from the end.',
    check: (args) => {
      const problem = arity('slice', args, 2, 3, 'a list or a text, a start and an optional end') ?? numberArgs('slice', args, 1)
      if (problem) return problem
      const kind = listOrText(args, 'slice')
      return typeof kind === 'string' ? (kind === 'text' ? t.text : args[0]!.type) : kind
    },
    run: ([value, start, end]) => {
      const from = integer(start, 'slice', 'start', -1_000_000, 1_000_000)
      const to = end === undefined ? undefined : integer(end, 'slice', 'end', -1_000_000, 1_000_000)
      if (typeof value === 'string') return characters(value).slice(from, to).join('')
      return list(value, 'slice').slice(from, to)
    }
  },
  {
    name: 'includes',
    group: 'list',
    signature: 'includes(listOrText, value)',
    arity: [2, 2],
    description: 'Whether a list holds the value, or a text holds the other text.',
    check: (args) => {
      const problem = arity('includes', args, 2, 2, 'a list or a text, and a value')
      if (problem) return problem
      const kind = listOrText(args, 'includes')
      if (typeof kind !== 'string') return kind
      const value = args[1]!.type
      if (kind === 'text') return fits(value, { kinds: ['text', 'url'] }) ? t.boolean : { arg: 1, code: 'type', problem: `includes looks for text in a text, not ${describeType(value)}` }
      const item = (args[0]!.type as { item: ExpressionType }).item
      if (!['text', 'url', 'number', 'boolean', 'date'].includes(required(item).kind)) return { arg: 0, code: 'type', problem: `includes compares text, numbers, dates or on/off values, not ${describeType(item)}` }
      return unify(item, value) && !mayBeEmpty(value) ? t.boolean : { arg: 1, code: 'type', problem: `includes looks for ${describeType(item)} in this list, not ${describeType(value)}` }
    },
    run: ([value, needle]) => {
      if (typeof value === 'string') return value.includes(text(needle, 'includes', 'value'))
      return list(value, 'includes').some(item => item === needle)
    }
  },
  {
    name: 'join',
    group: 'list',
    signature: 'join(list, separator?)',
    arity: [1, 2],
    description: 'A list of texts as one text, with a separator between them (", " by default).',
    check: (args) => {
      const problem = arity('join', args, 1, 2, 'a list of text and an optional separator')
      if (problem) return problem
      const type = args[0]!.type
      if (mayBeEmpty(type)) return { arg: 0, code: 'empty', problem: 'join\'s list may be empty here; give a fallback with ??' }
      if (type.kind !== 'list' || !fits(type.item, { kinds: ['text', 'url'] })) return { arg: 0, code: 'type', problem: `join takes a list of text, not ${describeType(type)}${type.kind === 'list' ? hint(type.item, ['text']) : ''}` }
      const separator = args[1]?.type
      if (separator && !fits(separator, { kinds: ['text'] })) return { arg: 1, code: 'type', problem: `join's separator must be text, not ${describeType(separator)}` }
      return t.text
    },
    run: ([value, separator = ', ']) => {
      const glue = text(separator, 'join', 'separator')
      const items = list(value, 'join').map((item, index) => text(item, 'join', `item ${index + 1}`))
      withinResult(items.reduce((sum, item) => sum + item.length, 0) + Math.max(0, items.length - 1) * glue.length, 'join')
      return items.join(glue)
    }
  },

  // Math.
  ...(['min', 'max'] as const).map((name): ExpressionFunction => ({
    name,
    group: 'math',
    signature: `${name}(a, b, …) or ${name}(list)`,
    arity: [1, LIMITS.args],
    description: `The ${name === 'min' ? 'smallest' : 'largest'} of some numbers, or of a list of numbers.`,
    check: (args) => {
      const first = args[0]?.type
      if (args.length === 1 && first?.kind === 'list') return fits(first.item, { kinds: ['number'] }) ? t.number : { arg: 0, code: 'type', problem: `${name} takes a list of numbers, not ${describeType(first)}` }
      return arity(name, args, 2, LIMITS.args, `2 to ${LIMITS.args} numbers or one list of numbers`) ?? numberArgs(name, args, 0) ?? t.number
    },
    run: (args) => {
      if (args.length === 1 && !Array.isArray(args[0])) throw new ExpressionError('arguments', `${name} takes 2 to ${LIMITS.args} numbers or one list of numbers`)
      const values = args.length === 1 ? args[0] as unknown[] : args
      if (!values.length) throw new ExpressionError('empty', `${name} of an empty list`)
      // A loop, not Math.min(...values): a list of data can be longer than a call's arguments may be.
      let out = number(values[0], name, 'number 1')
      for (let index = 1; index < values.length; index++) {
        const value = number(values[index], name, `number ${index + 1}`)
        if (name === 'min' ? value < out : value > out) out = value
      }
      return Object.is(out, -0) ? 0 : out
    }
  })),
  simple({
    name: 'round',
    group: 'math',
    description: 'A number rounded to a whole number, or to as many decimals as given (halves round up).',
    parameters: [{ name: 'number', kinds: ['number'] }, { name: 'decimals', kinds: ['number'], optional: true }],
    result: t.number,
    run: ([value, decimals]) => {
      const n = number(value, 'round', 'number')
      const places = decimals === undefined ? 0 : integer(decimals, 'round', 'decimals', 0, 10)
      // Shifting through the exponent avoids 1.005 * 100 = 100.49999…
      const rounded = shift(Math.round(shift(n, places)), -places)
      if (!Number.isFinite(rounded)) throw new ExpressionError('range', 'round gives a number out of range')
      return Object.is(rounded, -0) ? 0 : rounded
    }
  }),
  ...(['floor', 'ceil', 'abs'] as const).map(name => simple({
    name,
    group: 'math',
    description: { floor: 'A number rounded down.', ceil: 'A number rounded up.', abs: 'A number without its sign.' }[name],
    parameters: [{ name: 'number', kinds: ['number'] }],
    result: t.number,
    run: ([value]) => {
      const out = Math[name](number(value, name, 'number'))
      return Object.is(out, -0) ? 0 : out
    }
  }))
]

/** Every approved function by name. A Map: `constructor` and the like find nothing. */
export const FUNCTIONS: ReadonlyMap<string, ExpressionFunction> = new Map(FUNCTION_LIST.map(fn => [fn.name, fn]))

/** The approved function named `name`, or undefined. */
export const findFunction = (name: string): ExpressionFunction | undefined => FUNCTIONS.get(name)
