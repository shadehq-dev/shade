import { describe, expect, it } from 'vitest'
import { ExpressionError } from '../src/errors.ts'
import { evaluate, type ScopeValues } from '../src/evaluate.ts'
import { parseFormula } from '../src/formula.ts'
import { createRuntime } from '../src/runtime.ts'

const nl = createRuntime({ locale: 'nl-NL', timeZone: 'Europe/Amsterdam', translations: { 'cart.empty': 'Je winkelwagen is leeg' } })
const en = createRuntime({ locale: 'en-GB', translations: {} })

const values: ScopeValues = {
  entry: {
    title: 'Hello world',
    subtitle: null,
    count: 7,
    price: { amountCents: 123456, currency: 'EUR' },
    published: '2026-10-18',
    starts: '2026-10-18T14:30:00Z',
    featured: true,
    tags: ['a', 'b', 'c'],
    scores: [3, 9, 1],
    products: [{ name: 'Lamp', stock: 2 }, { name: 'Chair', stock: 0 }],
    author: null
  },
  state: { open: false, query: '  Shoes ' },
  position: 2
}

const run = (formula: string, runtime = nl, scope = values) => {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return evaluate(parsed.expression, scope, runtime)
}
/** The error a formula throws, as `code@path`, or the value when it doesn't throw. */
const fails = (formula: string, runtime = nl, scope = values) => {
  try {
    return { value: run(formula, runtime, scope) }
  } catch (error) {
    if (error instanceof ExpressionError) return `${error.code}@${error.path}: ${error.message}`
    throw error
  }
}

describe('evaluate: names, fields and literals', () => {
  it('reads roots and own fields, and nothing for a missing field', () => {
    expect(run('entry.title')).toBe('Hello world')
    expect(run('position')).toBe(2)
    expect(run('entry.subtitle')).toBeNull()
    expect(run('entry.missing')).toBeNull()
    expect(run('entry.author.name')).toBeNull()
    expect(run('first(entry.products).name')).toBe('Lamp')
    expect(run('\'x\'')).toBe('x')
    expect(run('-2.5')).toBe(-2.5)
    expect(run('null')).toBeNull()
  })

  it('refuses a root that isn\'t given, and fields of what isn\'t a record', () => {
    expect(fails('visitor.name')).toBe('unknown-name@: visitor is not available here')
    expect(fails('entry.title.length')).toBe('type@: entry.title is text, which has no field length')
    expect(fails('entry.tags.length')).toBe('type@: entry.tags is a list, which has no field length')
    expect(fails('entry.count.toFixed')).toMatch(/^type@: entry.count is a number/)
  })

  it('never reads the prototype, inherited fields, getters on classes, or values that are not plain data', () => {
    class Secretive {
      get secret() {
        return 'leaked'
      }
    }
    const inherited = Object.create({ secret: 'leaked' }) as Record<string, unknown>
    const scope: ScopeValues = {
      entry: { plain: { a: 1 }, inherited, instance: new Secretive(), fn: () => 'called', date: new Date(0), map: new Map([['a', 1]]), big: 10n, nan: Number.NaN }
    }
    expect(fails('entry.inherited.secret', nl, scope)).toMatch(/^data@: entry.inherited is not plain data/)
    expect(fails('entry.instance.secret', nl, scope)).toMatch(/^data@: entry.instance is not plain data/)
    expect(fails('entry.fn', nl, scope)).toMatch(/^data@: entry.fn is not plain data/)
    expect(fails('entry.date', nl, scope)).toMatch(/^data@/)
    expect(fails('entry.map', nl, scope)).toMatch(/^data@/)
    expect(fails('entry.big', nl, scope)).toMatch(/^data@/)
    expect(fails('entry.nan', nl, scope)).toMatch(/^range@/)
    expect(run('entry.plain.a', nl, scope)).toBe(1)
    expect(fails('x', nl, Object.create({ x: 1 }) as ScopeValues)).toMatch(/^data@/)
    expect(fails('x', nl, {})).toBe('unknown-name@: x is not available here')
    expect(() => evaluate({ type: 'path', root: 'hasOwnProperty', keys: [] }, {}, nl)).toThrow(/reserved/)
    // A record without a prototype is plain data too.
    expect(run('entry.a', nl, { entry: Object.assign(Object.create(null) as object, { a: 1 }) })).toBe(1)
  })

  it('refuses an expression that is not well formed instead of running it', () => {
    expect(() => evaluate({ type: 'path', root: '__proto__', keys: [] }, values, nl)).toThrow(ExpressionError)
    expect(() => evaluate({ type: 'call', name: 'constructor', args: [] }, values, nl)).toThrow(/reserved/)
    expect(() => evaluate({ type: 'code', source: 'process.exit()' }, values, nl)).toThrow(ExpressionError)
    expect(() => evaluate(JSON.parse('{"type":"literal","value":1,"__proto__":{"x":1}}'), values, nl)).toThrow(ExpressionError)
    expect(() => evaluate({ type: 'literal', value: 1 }, [] as unknown as ScopeValues, nl)).toThrow(/plain record/)
  })
})

describe('evaluate: every operator', () => {
  it('== and != compare without converting', () => {
    expect(run('entry.count == 7')).toBe(true)
    expect(run('entry.count != 7')).toBe(false)
    expect(run('entry.title == \'Hello world\'')).toBe(true)
    expect(run('entry.subtitle == null')).toBe(true)
    expect(run('entry.missing == null')).toBe(true)
    expect(run('entry.subtitle != null')).toBe(false)
    expect(run('entry.featured == true')).toBe(true)
    expect(fails('entry.tags == entry.tags')).toMatch(/^type@: == compares text, numbers, dates or on\/off values, not a list/)
  })

  it('< <= > >= on numbers, texts and dates with a time (by moment, whatever the offset)', () => {
    expect(run('entry.count < 8')).toBe(true)
    expect(run('entry.count <= 7')).toBe(true)
    expect(run('entry.count > 7')).toBe(false)
    expect(run('entry.count >= 7')).toBe(true)
    expect(run('\'apple\' < \'banana\'')).toBe(true)
    expect(run('\'2026-10-18T14:30:00Z\' < \'2026-10-18T15:00:00+02:00\'')).toBe(false)
    expect(run('\'2026-10-18T14:30:00Z\' > \'2026-10-18T15:00:00+02:00\'')).toBe(true)
    expect(fails('entry.count < \'8\'')).toMatch(/^type@: < compares two numbers, two texts or two dates, not a number and text/)
    expect(fails('entry.subtitle < \'x\'')).toMatch(/^empty@/)
  })

  it('refuses a date with a time that isn\'t a real one, never comparing it some other way', () => {
    for (const operator of ['<', '<=', '>', '>=', '==', '!=']) {
      expect(fails(`'2026-13-45T99:99Z' ${operator} '2026-01-01T00:00Z'`), operator).toBe(`type@: ${operator} compares dates with a time, and "2026-13-45T99:99Z" is not a real date and time`)
    }
    expect(fails('\'2026-01-01T00:00Z\' >= \'2026-02-30T10:00Z\'')).toMatch(/"2026-02-30T10:00Z" is not a real date and time/)
    expect(fails('\'2026-01-01T24:00Z\' == \'2026-01-02T00:00Z\'')).toMatch(/^type@/)
    expect(fails('\'2026-01-01T10:00+24:00\' == \'2026-01-02T00:00Z\'')).toMatch(/^type@/)
    // formatDate reads them as strictly: a 30 February is not rolled over into March.
    expect(fails('formatDate(\'2026-02-30T10:00Z\')')).toMatch(/^type@: formatDate needs a date/)
    expect(run('formatDate(\'2028-02-29T10:00Z\', \'long\')', en)).toBe('29 February 2028')
    expect(run('formatDate(\'0099-01-01\', \'long\')', en)).toBe('1 January 99')
  })

  it('== and != compare dates with a time by moment too, so a == b is exactly a <= b && a >= b', () => {
    const a = '\'2026-10-18T14:30:00Z\''
    const b = '\'2026-10-18T16:30+02:00\''
    expect(run(`${a} == ${b}`)).toBe(true)
    expect(run(`${a} != ${b}`)).toBe(false)
    expect(run(`${a} <= ${b} && ${a} >= ${b}`)).toBe(true)
    expect(run(`${a} == '2026-10-18T14:30:00.000Z'`)).toBe(true)
    expect(run(`${a} == '2026-10-18T14:31Z'`)).toBe(false)
    // Without an offset a time is UTC, as everywhere else.
    expect(run(`${a} == '2026-10-18T14:30'`)).toBe(true)
    // Days and other texts are compared character by character.
    expect(run('\'2026-10-18\' == \'2026-10-18\'')).toBe(true)
    // A day is a date too: next to a date with a time it is its midnight UTC.
    expect(run('\'2026-10-18\' == \'2026-10-18T00:00Z\'')).toBe(true)
  })

  it('compares a day with a date with a time by moment, a day being its midnight UTC', () => {
    // 23:30 at -05:00 on the 18th is 04:30Z on the 19th: after the midnight that starts the 19th.
    expect(run('\'2026-10-18T23:30-05:00\' < \'2026-10-19\'')).toBe(false)
    expect(run('\'2026-10-18T23:30-05:00\' > \'2026-10-19\'')).toBe(true)
    expect(run('\'2026-10-19\' < \'2026-10-18T23:30-05:00\'')).toBe(true)
    expect(run('\'2026-10-19\' <= \'2026-10-19T00:00+00:00\'')).toBe(true)
    expect(run('\'2026-10-19\' >= \'2026-10-19T00:00+00:00\'')).toBe(true)
    expect(run('\'2026-10-19\' == \'2026-10-19T02:00+02:00\'')).toBe(true)
    expect(run('\'2026-10-19\' != \'2026-10-19T02:00+02:00\'')).toBe(false)
    expect(run('\'2026-10-19T01:00Z\' == \'2026-10-19\'')).toBe(false)
    // Two days still compare as text, which is the same order.
    expect(run('\'2026-10-18\' < \'2026-10-19\'')).toBe(true)
    // Not a real day is still an error.
    expect(fails('\'2026-02-30\' < \'2026-10-19T00:00Z\'')).toMatch(/^type@: < compares dates/)
  })

  it('&& || ! take on/off values only, and && and || stop early', () => {
    expect(run('entry.featured && !state.open')).toBe(true)
    expect(run('state.open || entry.featured')).toBe(true)
    expect(run('state.open && entry.missing.anything')).toBe(false)
    expect(run('entry.featured || visitor.name')).toBe(true)
    expect(fails('entry.title && true')).toMatch(/^type@left: An on\/off value \(true or false\) is needed here, not text/)
    expect(fails('entry.featured && entry.count')).toMatch(/^type@right:/)
    expect(fails('!entry.subtitle')).toMatch(/^empty@operand:/)
  })

  it('?? gives the fallback only for nothing', () => {
    expect(run('entry.subtitle ?? \'none\'')).toBe('none')
    expect(run('entry.title ?? \'none\'')).toBe('Hello world')
    expect(run('entry.missing ?? 0')).toBe(0)
    expect(run('state.open ?? true')).toBe(false)
    expect(run('entry.title ?? visitor.name')).toBe('Hello world')
  })

  it('+ adds numbers and joins texts, and nothing else', () => {
    expect(run('entry.count + 1')).toBe(8)
    expect(run('entry.title + \'!\'')).toBe('Hello world!')
    expect(fails('entry.title + entry.count')).toBe('type@: + adds two numbers or joins two texts, not text and a number (format a number with formatNumber first)')
    expect(fails('entry.subtitle + \'x\'')).toBe('empty@: + needs two values, not nothing')
    expect(fails('entry.tags + entry.tags')).toMatch(/^type@/)
  })

  it('- * / % on numbers, with division by zero and overflow as errors', () => {
    expect(run('entry.count - 10')).toBe(-3)
    expect(run('entry.count * 2')).toBe(14)
    expect(run('entry.count / 2')).toBe(3.5)
    expect(run('entry.count % 4')).toBe(3)
    expect(run('-entry.count')).toBe(-7)
    expect(run('0 * -1')).toBe(0)
    expect(Object.is(run('0 * -1'), -0)).toBe(false)
    expect(fails('entry.count / 0')).toBe('range@: Division by zero')
    expect(fails('entry.count % (1 - 1)')).toBe('range@: Remainder of a division by zero')
    expect(fails('1e308 * 10')).toBe('range@: * gives a number out of range')
    expect(fails('entry.count - \'1\'')).toMatch(/^type@: - needs two numbers/)
    expect(fails('-entry.title')).toMatch(/^type@: - needs two numbers/)
    expect(fails('entry.subtitle * 2')).toMatch(/^empty@/)
  })

  it('a ternary tests an on/off value and runs one branch', () => {
    expect(run('state.open ? \'Close\' : \'Open\'')).toBe('Open')
    expect(run('entry.featured ? \'Yes\' : visitor.name')).toBe('Yes')
    expect(fails('entry.title ? 1 : 2')).toMatch(/^type@test:/)
  })

  it('points an error at the part that failed', () => {
    expect(fails('upper(entry.title) + lower(entry.count)')).toBe('type@right: lower\'s text must be text, not a number')
    expect(fails('state.open ? 1 : (entry.featured ? entry.count / 0 : 2)')).toBe('range@else.then: Division by zero')
  })
})

describe('evaluate: every function', () => {
  it('formats dates per locale and time zone', () => {
    expect(run('formatDate(entry.published)')).toBe('18 okt 2026')
    expect(run('formatDate(entry.published, \'long\')')).toBe('18 oktober 2026')
    expect(run('formatDate(entry.published, \'full\')')).toBe('zondag 18 oktober 2026')
    expect(run('formatDate(entry.published, \'short\')')).toBe('18-10-2026')
    expect(run('formatDate(entry.published, \'long\')', en)).toBe('18 October 2026')
    expect(run('formatDate(entry.starts, \'time\')')).toBe('16:30')
    expect(run('formatDate(entry.starts, \'time\')', en)).toBe('14:30')
    expect(run('formatDate(entry.starts, \'datetime\')')).toMatch(/^18 okt 2026.*16:30$/)
    expect(run('formatDate(\'2026-10-18T23:30:00\', \'long\')')).toBe('19 oktober 2026')
    expect(fails('formatDate(entry.published, \'time\')')).toMatch(/^type@: formatDate can't show the time of a date without one/)
    expect(fails('formatDate(\'2026-02-30\')')).toMatch(/^type@: formatDate needs a date/)
    expect(fails('formatDate(\'next tuesday\')')).toMatch(/^type@: formatDate needs a date/)
    expect(fails('formatDate(entry.subtitle)')).toMatch(/^empty@/)
    expect(fails('formatDate(entry.published, \'yyyy\')')).toMatch(/^arguments@/)
  })

  it('formats a day and a date-time apart on a site in UTC, in either order', () => {
    // A day is read in UTC and a date-time in the site's zone: in UTC both share a zone, not a format.
    for (const order of [['published', 'starts'], ['starts', 'published']]) {
      const utc = createRuntime({ locale: 'en-GB', translations: {} })
      const formatted = Object.fromEntries(order.map(field => [field, run(`formatDate(entry.${field}, 'datetime')`, utc)]))
      expect(formatted.published).toBe('18 Oct 2026')
      expect(formatted.starts).toMatch(/^18 Oct 2026.*14:30$/)
    }
  })

  it('formats numbers and money per locale', () => {
    expect(run('formatNumber(1234.5)')).toBe('1.234,5')
    expect(run('formatNumber(1234.5)', en)).toBe('1,234.5')
    expect(run('formatNumber(2, 2)')).toBe('2,00')
    expect(fails('formatNumber(2, 11)')).toMatch(/^range@: formatNumber's decimals must be a whole number from 0 to 10/)
    expect(fails('formatNumber(2, 1.5)')).toMatch(/^range@/)
    expect(String(run('formatMoney(entry.price)')).replace(/\s/g, ' ')).toBe('€ 1.234,56')
    expect(run('formatMoney(entry.price)', en)).toBe('€1,234.56')
    expect(fails('formatMoney(entry.count)')).toMatch(/^type@: formatMoney needs an amount of money/)
    expect(fails('formatMoney(x)', nl, { x: { amountCents: 1.5, currency: 'EUR' } })).toMatch(/^range@/)
    expect(fails('formatMoney(x)', nl, { x: { amountCents: 1, currency: 'euro' } })).toMatch(/^type@: formatMoney needs a currency code/)
    expect(fails('formatMoney(x)', nl, { x: { amountCents: 1, currency: 'ZZZ' } })).toEqual({ value: expect.any(String) })
  })

  it('translates by key, and refuses a key the site doesn\'t have', () => {
    expect(run('translate(\'cart.empty\')')).toBe('Je winkelwagen is leeg')
    expect(fails('translate(\'cart.empty\')', en)).toBe('translation@: There is no translation cart.empty in en-GB')
    expect(fails('translate(\'constructor\')')).toMatch(/^translation@/)
  })

  it('text helpers', () => {
    expect(run('lower(entry.title)')).toBe('hello world')
    expect(run('upper(entry.title)')).toBe('HELLO WORLD')
    expect(run('trim(state.query)')).toBe('Shoes')
    expect(run('startsWith(entry.title, \'Hello\')')).toBe(true)
    expect(run('startsWith(entry.title, \'world\')')).toBe(false)
    expect(run('replace(entry.title, \'o\', \'0\')')).toBe('Hell0 w0rld')
    expect(run('replace(\'a.b.c\', \'.\', \'$&\')')).toBe('a$&b$&c')
    expect(fails('replace(entry.title, \'\', \'x\')')).toBe('range@: replace needs a text to search for')
    expect(run('includes(entry.title, \'lo w\')')).toBe(true)
    expect(run('slice(\'😀ab\', 0, 2)')).toBe('😀a')
    expect(run('slice(entry.title, -5)')).toBe('world')
    expect(run('length(\'😀ab\')')).toBe(3)
    expect(fails('lower(entry.count)')).toBe('type@: lower\'s text must be text, not a number')
    expect(fails('upper(entry.subtitle)')).toBe('empty@: upper\'s text must be text, not nothing')
  })

  it('list helpers', () => {
    expect(run('length(entry.tags)')).toBe(3)
    expect(run('isEmpty(entry.tags)')).toBe(false)
    expect(run('isEmpty(slice(entry.tags, 3))')).toBe(true)
    expect(run('isEmpty(entry.subtitle)')).toBe(true)
    expect(run('isEmpty(entry.price)')).toBe(false)
    expect(run('isEmpty(\'\')')).toBe(true)
    expect(run('first(entry.tags)')).toBe('a')
    expect(run('last(entry.tags)')).toBe('c')
    expect(run('first(slice(entry.tags, 3))')).toBeNull()
    expect(run('slice(entry.tags, 1)')).toEqual(['b', 'c'])
    expect(run('slice(entry.tags, 0, -1)')).toEqual(['a', 'b'])
    expect(run('includes(entry.tags, \'b\')')).toBe(true)
    expect(run('includes(entry.scores, 4)')).toBe(false)
    expect(run('join(entry.tags)')).toBe('a, b, c')
    expect(run('join(entry.tags, \' · \')')).toBe('a · b · c')
    expect(fails('join(entry.scores)')).toBe('type@: join\'s item 1 must be text, not a number')
    expect(fails('first(entry.title)')).toBe('type@: first needs a list, not text')
    expect(fails('slice(entry.tags, 0.5)')).toMatch(/^range@/)
    expect(fails('length(entry.count)')).toMatch(/^type@/)
  })

  it('math', () => {
    expect(run('min(4, entry.count, 2)')).toBe(2)
    expect(run('max(entry.scores)')).toBe(9)
    expect(run('min(entry.scores)')).toBe(1)
    expect(fails('max(slice(entry.scores, 3))')).toBe('empty@: max of an empty list')
    expect(fails('max(x)', nl, { x: [1, 'two'] })).toMatch(/^type@/)
    expect(run('round(2.5)')).toBe(3)
    expect(run('round(1.005, 2)')).toBe(1.01)
    expect(run('round(-0.4)')).toBe(0)
    expect(Object.is(run('round(-0.4)'), -0)).toBe(false)
    expect(run('floor(2.7)')).toBe(2)
    expect(run('ceil(2.1)')).toBe(3)
    expect(run('abs(-3)')).toBe(3)
    expect(fails('round(2, 11)')).toMatch(/^range@/)
    expect(fails('abs(\'3\')')).toMatch(/^type@/)
  })

  it('rounds tiny and huge numbers, written with an exponent, as any other', () => {
    expect(run('round(0.0000001)')).toBe(0)
    expect(run('round(0.00000015, 7)')).toBe(0.0000002)
    expect(run('round(1.5e-7, 2)')).toBe(0)
    expect(run('round(1e21)')).toBe(1e21)
    expect(run('round(1.5e21, 3)')).toBe(1.5e21)
    expect(run('round(-0.0000001)')).toBe(0)
    expect(run('round(123456789.987654, 4)')).toBe(123456789.9877)
  })

  it('takes the min and max of a list longer than a call may have arguments', () => {
    const many = Array.from({ length: 300_000 }, (_, index) => (index * 7919) % 300_001)
    expect(fails('min(x)', nl, { x: many })).toEqual({ value: 0 })
    expect(fails('max(x)', nl, { x: many })).toEqual({ value: many.reduce((a, b) => Math.max(a, b)) })
    expect(fails('min(x)', nl, { x: [...many, 'one'] })).toMatch(/^type@: min's number 300001 must be a number/)
  })

  it('checks a call\'s number of arguments again when it runs', () => {
    expect(() => nl.call('formatNumber', 1, 2, 3)).toThrow(expect.objectContaining({ code: 'arguments', message: 'formatNumber(number, decimals?) takes 1 to 2 arguments, not 3' }))
    expect(() => nl.call('upper')).toThrow(expect.objectContaining({ code: 'arguments' }))
    expect(() => nl.call('min', 5)).toThrow(expect.objectContaining({ code: 'arguments', message: 'min takes 2 to 8 numbers or one list of numbers' }))
    expect(() => nl.call('min', 1, 2, 3, 4, 5, 6, 7, 8, 9)).toThrow(expect.objectContaining({ code: 'arguments' }))
    expect(fails('formatNumber(1, 2, 3)')).toMatch(/^arguments@: formatNumber\(number, decimals\?\) takes 1 to 2 arguments, not 3/)
    expect(nl.call('min', 5, 3)).toBe(3)
  })

  it('refuses a function that isn\'t approved, whatever the runtime is asked', () => {
    expect(() => nl.call('constructor')).toThrow(/not an approved function/)
    expect(() => nl.call('__proto__')).toThrow(/not an approved function/)
    expect(() => nl.call('eval', '1')).toThrow(/not an approved function/)
    expect(fails('eval(\'1\')')).toMatch(/^unknown-function@/)
  })

  it('limits the texts it builds', () => {
    const scope = { long: 'x'.repeat(60_000) }
    expect(fails('long + long', nl, scope)).toMatch(/^range@: \+ gives a text longer than 100000 characters/)
    expect(fails('replace(long, \'x\', \'yy\')', nl, scope)).toMatch(/^range@/)
    expect(fails('join(list)', nl, { list: [scope.long, scope.long] })).toMatch(/^range@/)
    // Checked before the text is built: a million characters with a thousand-character replacement is a billion.
    const huge = { text: 'a'.repeat(1_000_000), by: 'b'.repeat(1000), list: Array.from({ length: 5000 }, () => 'c'.repeat(1000)) }
    expect(fails('replace(text, \'a\', by)', nl, huge)).toMatch(/^range@: replace gives a text longer than 100000 characters/)
    expect(fails('join(list, by)', nl, huge)).toMatch(/^range@: join gives a text longer than 100000 characters/)
    expect(fails('join(list)', nl, { list: Array.from({ length: 60_000 }, () => '') })).toMatch(/^range@: join gives a text longer than 100000 characters/)
    expect(run('replace(\'a.b\', \'.\', \'--\')')).toBe('a--b')
    expect(run('join(list, \'-\')', nl, { list: ['x', 'y'] })).toBe('x-y')
    // A case can take more characters than the text had: 60,000 ß are 120,000 characters in uppercase.
    expect(fails('upper(sharp)', nl, { sharp: 'ß'.repeat(60_000) })).toMatch(/^range@: upper gives a text longer than 100000 characters/)
    expect(fails('lower(dotted)', en, { dotted: 'İ'.repeat(60_000) })).toMatch(/^range@: lower gives a text longer than 100000 characters/)
    expect(run('upper(sharp)', nl, { sharp: 'ß'.repeat(1000) })).toHaveLength(2000)
  })
})

describe('createRuntime', () => {
  it('refuses a locale or time zone that doesn\'t exist', () => {
    expect(() => createRuntime({ locale: 'not a locale!' })).toThrow(ExpressionError)
    expect(() => createRuntime({ locale: 'nl', timeZone: 'Mars/Olympus' })).toThrow(/time zone/)
  })

  it('is frozen and has no prototype, so compiled code reaches nothing else through it', () => {
    expect(Object.isFrozen(nl)).toBe(true)
    expect(Object.getPrototypeOf(nl)).toBeNull()
    expect((nl as unknown as Record<string, unknown>).constructor).toBeUndefined()
  })
})
