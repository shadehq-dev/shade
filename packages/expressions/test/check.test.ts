import { describe, expect, it } from 'vitest'
import { checkExpression, closest, type TypeScope } from '../src/check.ts'
import { parseFormula } from '../src/formula.ts'
import { FUNCTIONS } from '../src/functions.ts'
import { assignable, describeType, t, type Expected } from '../src/types.ts'

const product = t.object({ id: t.text, name: t.text, price: t.money, stock: t.number, tags: t.list(t.text), featured: t.boolean })
const scope: TypeScope = {
  names: {
    entry: t.object({
      title: t.text,
      subtitle: t.optional(t.text),
      published: t.date,
      website: t.url,
      body: t.richtext,
      link: t.link,
      photo: t.image,
      count: t.number,
      rating: t.optional(t.number),
      featured: t.boolean,
      products: t.list(product),
      scores: t.list(t.number),
      author: t.optional(t.object({ name: t.text })),
      feed: t.source(product)
    }),
    site: t.object({ name: t.text }),
    state: t.object({ open: t.boolean, query: t.text }),
    product,
    position: t.number
  },
  unavailable: { visitor: 'The visitor\'s data is only available inside a server island' },
  translations: new Set(['cart.empty'])
}

const parse = (formula: string) => {
  const parsed = parseFormula(formula)
  if (!parsed.ok) throw new Error(`${formula}: ${parsed.problem.message}`)
  return parsed.expression
}
/** The type a formula gives, in plain English, or its first issue as `code@path: message`. */
const typeOf = (formula: string, expected?: Expected) => {
  const result = checkExpression(parse(formula), scope, expected)
  return result.ok ? describeType(result.type) : `${result.issues[0]!.code}@${result.issues[0]!.path}: ${result.issues[0]!.message}`
}

describe('checkExpression: names and fields', () => {
  it('types literals, paths and fields', () => {
    expect(typeOf('\'x\'')).toBe('text')
    expect(typeOf('3')).toBe('a number')
    expect(typeOf('true')).toBe('on/off (true or false)')
    expect(typeOf('null')).toBe('nothing (null)')
    expect(typeOf('entry.title')).toBe('text')
    expect(typeOf('entry.subtitle')).toBe('text or nothing')
    expect(typeOf('entry.products')).toBe('a list of records')
    expect(typeOf('entry.feed')).toBe('a data source of records')
    expect(typeOf('entry.author.name')).toBe('text or nothing')
    expect(typeOf('product.price')).toBe('an amount of money')
    expect(typeOf('position')).toBe('a number')
  })

  it('refuses unknown names and fields with a suggestion, and names unavailable here with why', () => {
    expect(typeOf('entry.titel')).toBe('unknown-field@: entry has no field titel; did you mean title?')
    expect(typeOf('entri.title')).toBe('unknown-name@: entri is not a name available here; did you mean entry?')
    expect(typeOf('nothingLikeIt')).toBe('unknown-name@: nothingLikeIt is not a name available here')
    expect(typeOf('visitor.name')).toBe('not-available@: The visitor\'s data is only available inside a server island')
    expect(typeOf('entry.title.length')).toMatch(/^type@: entry.title is text, which has no fields to read \(length\)/)
    expect(typeOf('entry.products.name')).toMatch(/use first\(…\), last\(…\) or a loop/)
    expect(typeOf('first(entry.products).nme')).toMatch(/^unknown-field@: The value has no field nme; did you mean name\?/)
  })

  it('reads through nothing: a field of something that may be nothing may be nothing', () => {
    expect(typeOf('first(entry.products).name')).toBe('text or nothing')
    expect(typeOf('first(entry.products).tags')).toBe('a list of text or nothing')
  })

  it('suggests close names only', () => {
    expect(closest('titel', ['title', 'name'])).toBe('title')
    expect(closest('xyz', ['title', 'name'])).toBeUndefined()
  })
})

describe('checkExpression: operators', () => {
  it('== and != compare values of one type, and nothing with what may be nothing', () => {
    for (const op of ['==', '!=']) {
      expect(typeOf(`entry.title ${op} 'x'`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.website ${op} 'https://example.com'`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.count ${op} 3`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.featured ${op} true`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.subtitle ${op} null`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.title ${op} 3`)).toBe(`type@: ${op} compares values of one type, not text and a number`)
      expect(typeOf(`entry.title ${op} null`)).toMatch(/^type@left: This is never nothing \(text\)/)
      expect(typeOf(`null ${op} null`)).toMatch(/between two nothings/)
      expect(typeOf(`entry.products ${op} entry.products`)).toMatch(/^type@left: .* compares text, numbers, dates or on\/off values, not a list of records/)
      expect(typeOf(`product.price ${op} product.price`)).toMatch(/^type@left: .*not an amount of money/)
    }
  })

  it('< <= > >= compare two numbers, two texts or two dates', () => {
    for (const op of ['<', '<=', '>', '>=']) {
      expect(typeOf(`entry.count ${op} 3`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.title ${op} 'm'`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.published ${op} entry.published`)).toBe('on/off (true or false)')
      expect(typeOf(`entry.count ${op} '3'`)).toMatch(/^type@: .* compares two numbers, two texts or two dates, not a number and text/)
      expect(typeOf(`entry.rating ${op} 3`)).toMatch(/^empty@left: .* may be nothing; give a fallback with \?\?/)
      expect(typeOf(`entry.featured ${op} true`)).toMatch(/^type@:/)
    }
  })

  it('&&, || and ! take on/off values only, never truthiness', () => {
    expect(typeOf('entry.featured && state.open')).toBe('on/off (true or false)')
    expect(typeOf('entry.featured || !state.open')).toBe('on/off (true or false)')
    expect(typeOf('entry.title && true')).toBe('type@left: && joins on/off values, not text; compare it first, such as x != \'\'')
    expect(typeOf('true || entry.count')).toMatch(/^type@right: \|\| joins on\/off values, not a number/)
    expect(typeOf('!entry.title')).toBe('type@operand: ! turns on/off values around, not text')
    expect(typeOf('!entry.subtitle')).toMatch(/^empty@operand:/)
  })

  it('?? gives a fallback for what may be nothing, of the same type', () => {
    expect(typeOf('entry.subtitle ?? \'\'')).toBe('text')
    expect(typeOf('entry.rating ?? 0')).toBe('a number')
    expect(typeOf('entry.author.name ?? entry.title')).toBe('text')
    expect(typeOf('entry.subtitle ?? null')).toBe('text or nothing')
    expect(typeOf('entry.title ?? \'x\'')).toBe('type@left: The left side of ?? is never nothing (text), so the fallback is never used')
    expect(typeOf('entry.rating ?? \'none\'')).toBe('type@right: The fallback must be a number too, not text')
  })

  it('+ adds numbers or joins texts, never a text and a number', () => {
    expect(typeOf('entry.count + 1')).toBe('a number')
    expect(typeOf('entry.title + \'!\'')).toBe('text')
    expect(typeOf('\'/shop/\' + entry.website')).toBe('text')
    expect(typeOf('entry.title + entry.count')).toBe('type@: + adds two numbers or joins two texts, not text and a number; format it with formatNumber(…)')
    expect(typeOf('\'On \' + entry.published')).toMatch(/format it with formatDate/)
    expect(typeOf('\'Price \' + product.price')).toMatch(/format it with formatMoney/)
    expect(typeOf('entry.subtitle + \'!\'')).toMatch(/^empty@left:/)
    expect(typeOf('entry.featured + 1')).toMatch(/^type@:/)
  })

  it('- * / % work on numbers, and a division by a written zero is refused', () => {
    for (const op of ['-', '*', '/', '%']) {
      expect(typeOf(`entry.count ${op} 2`)).toBe('a number')
      expect(typeOf(`entry.count ${op} '2'`)).toBe(`type@right: ${op} works on numbers, not text`)
      expect(typeOf(`product.price ${op} 2`)).toBe(`type@left: ${op} works on numbers, not an amount of money`)
    }
    expect(typeOf('entry.count / 0')).toBe('type@right: Division by zero')
    expect(typeOf('entry.count % 0')).toBe('type@right: Division by zero')
    expect(typeOf('-entry.count')).toBe('a number')
    expect(typeOf('-entry.title')).toBe('type@operand: - makes a number negative, not text')
  })

  it('a ternary tests an on/off value and gives one type', () => {
    expect(typeOf('state.open ? \'Close\' : \'Open\'')).toBe('text')
    expect(typeOf('state.open ? entry.title : null')).toBe('text or nothing')
    expect(typeOf('state.open ? entry.website : entry.title')).toBe('text')
    expect(typeOf('state.open ? 1 : \'one\'')).toBe('type@else: Both branches must give the same type: one gives a number, the other text')
    expect(typeOf('entry.title ? 1 : 2')).toMatch(/^type@test: A condition is on\/off, not text/)
    expect(typeOf('entry.rating ? 1 : 2')).toMatch(/^empty@test:/)
  })

  it('reports each wrong part once, without cascading, pointing at it', () => {
    const result = checkExpression(parse('upper(entry.titel) + lower(entri)'), scope)
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'unknown-field', path: 'left.args.0' }, { code: 'unknown-name', path: 'right.args.0' }] })
    if (!result.ok) expect(result.issues).toHaveLength(2)
  })
})

describe('checkExpression: where it stands', () => {
  const text: Expected = { kinds: ['text', 'url'], empty: true }
  const decide: Expected = { kinds: ['boolean'] }
  it('accepts what fits the place, and says what the place needs', () => {
    expect(typeOf('entry.title', text)).toBe('text')
    expect(typeOf('entry.subtitle', text)).toBe('text or nothing')
    expect(typeOf('entry.featured', decide)).toBe('on/off (true or false)')
    // A text can't stand where a toggle is expected.
    expect(typeOf('entry.title', decide)).toBe('type@: On/off (true or false) is needed here, not text')
    expect(typeOf('entry.count', text)).toBe('type@: Text or a URL (or nothing) is needed here, not a number; format it with formatNumber(…)')
    expect(typeOf('entry.published', text)).toMatch(/format it with formatDate/)
    expect(typeOf('first(entry.products).featured', decide)).toBe('empty@: This may be nothing, and on/off (true or false) is needed here; give a fallback with ??')
    expect(typeOf('first(entry.products).featured ?? false', decide)).toBe('on/off (true or false)')
  })

  it('refuses a malformed expression before typing it', () => {
    expect(checkExpression({ type: 'path', root: '__proto__', keys: [] }, scope)).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
    expect(checkExpression('entry.title', scope)).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
  })

  it('assignable: exactly the kept type, down to a list\'s items, with a URL counted as text', () => {
    expect(assignable(t.text, t.text)).toBe(true)
    expect(assignable(t.url, t.text)).toBe(true)
    expect(assignable(t.text, t.url)).toBe(false)
    expect(assignable(t.null, t.text)).toBe(false)
    expect(assignable(t.optional(t.text), t.text)).toBe(false)
    expect(assignable(t.text, t.optional(t.text))).toBe(true)
    expect(assignable(t.list(t.number), t.list(t.number))).toBe(true)
    expect(assignable(t.list(t.object({ id: t.number })), t.list(t.number))).toBe(false)
    expect(assignable(t.list(t.text), t.list(t.number))).toBe(false)
    expect(assignable(t.source(t.number), t.list(t.number))).toBe(false)
    expect(assignable(t.object({ a: t.text }), t.object({ a: t.text }))).toBe(true)
    expect(assignable(t.object({ a: t.text, b: t.text }), t.object({ a: t.text }))).toBe(false)
  })

  it('never finds a root on the scope\'s prototype', () => {
    const bare: TypeScope = { names: {} }
    expect(checkExpression({ type: 'path', root: 'hasOwn', keys: [] }, bare)).toMatchObject({ ok: false, issues: [{ code: 'unknown-name' }] })
  })
})

describe('checkExpression: the approved functions', () => {
  it('knows every function by name, and suggests one for a typo', () => {
    expect(typeOf('frmatDate(entry.published)')).toBe('unknown-function@: frmatDate is not an approved function; did you mean formatDate?')
    expect(typeOf('eval(\'1\')')).toBe('unknown-function@: eval is not an approved function')
    expect(typeOf('fetch(\'/x\')')).toBe('unknown-function@: fetch is not an approved function')
    expect([...FUNCTIONS.keys()].sort()).toEqual(['abs', 'ceil', 'first', 'floor', 'formatDate', 'formatMoney', 'formatNumber', 'includes', 'isEmpty', 'join', 'last', 'length', 'lower', 'max', 'min', 'replace', 'round', 'slice', 'startsWith', 'translate', 'trim', 'upper'])
    for (const fn of FUNCTIONS.values()) expect(fn.signature.startsWith(fn.name)).toBe(true)
  })

  it('formatDate, formatNumber, formatMoney and translate', () => {
    expect(typeOf('formatDate(entry.published)')).toBe('text')
    expect(typeOf('formatDate(entry.published, \'long\')')).toBe('text')
    expect(typeOf('formatDate(entry.published, \'yyyy\')')).toBe('arguments@args.1: formatDate\'s style is one of \'short\', \'medium\', \'long\', \'full\', \'datetime\', \'time\', written as it is')
    expect(typeOf('formatDate(entry.published, entry.title)')).toMatch(/^arguments@args.1:/)
    expect(typeOf('formatDate(entry.title)')).toBe('type@args.0: formatDate\'s date must be a date, not text')
    expect(typeOf('formatDate()')).toMatch(/^arguments@: formatDate takes 1 to 2 arguments \(date, style\?\), not 0/)
    expect(typeOf('formatNumber(entry.count)')).toBe('text')
    expect(typeOf('formatNumber(entry.count, 2)')).toBe('text')
    expect(typeOf('formatNumber(entry.rating)')).toMatch(/^empty@args.0: .* give a fallback with \?\?/)
    expect(typeOf('formatNumber(entry.title)')).toMatch(/^type@args.0:/)
    expect(typeOf('formatMoney(product.price)')).toBe('text')
    expect(typeOf('formatMoney(product.stock)')).toBe('type@args.0: formatMoney\'s amount must be an amount of money, not a number')
    expect(typeOf('translate(\'cart.empty\')')).toBe('text')
    expect(typeOf('translate(\'cart.missing\')')).toBe('arguments@args.0: The site has no translation cart.missing')
    expect(typeOf('translate(entry.title)')).toMatch(/^arguments@args.0: translate's key is written as it is/)
    expect(checkExpression(parse('translate(\'cart.empty\')'), { names: {} })).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/no translation keys were given/) }] })
  })

  it('text helpers', () => {
    for (const fn of ['lower', 'upper', 'trim']) {
      expect(typeOf(`${fn}(entry.title)`)).toBe('text')
      expect(typeOf(`${fn}(entry.count)`)).toMatch(/^type@args.0:/)
      expect(typeOf(`${fn}(entry.subtitle)`)).toMatch(/^empty@args.0:/)
      expect(typeOf(`${fn}()`)).toMatch(/^arguments@:/)
    }
    expect(typeOf('startsWith(entry.website, \'https:\')')).toBe('on/off (true or false)')
    expect(typeOf('startsWith(entry.title, 1)')).toMatch(/^type@args.1:/)
    expect(typeOf('replace(entry.title, \'-\', \' \')')).toBe('text')
    expect(typeOf('replace(entry.title, \'-\')')).toMatch(/^arguments@: replace takes 3 arguments/)
    expect(typeOf('includes(entry.title, \'sale\')')).toBe('on/off (true or false)')
    expect(typeOf('includes(entry.title, 1)')).toMatch(/^type@args.1: includes looks for text in a text/)
    expect(typeOf('slice(entry.title, 0, 3)')).toBe('text')
    expect(typeOf('length(entry.title)')).toBe('a number')
    expect(typeOf('isEmpty(entry.subtitle)')).toBe('on/off (true or false)')
  })

  it('list helpers', () => {
    expect(typeOf('length(entry.products)')).toBe('a number')
    expect(typeOf('length(entry.count)')).toBe('type@args.0: length takes a list or text, not a number')
    expect(typeOf('isEmpty(entry.products)')).toBe('on/off (true or false)')
    expect(typeOf('isEmpty(entry.count)')).toMatch(/^type@args.0:/)
    // An image, a link or rich text that may be nothing (a component's optional image, C5b).
    expect(typeOf('isEmpty(entry.photo)')).toBe('on/off (true or false)')
    expect(typeOf('first(entry.products)')).toBe('a record (id, name, price, stock, …) or nothing')
    expect(typeOf('last(entry.scores)')).toBe('a number or nothing')
    expect(typeOf('first(entry.title)')).toBe('type@args.0: first takes a list, not text')
    expect(typeOf('slice(entry.products, 0, 3)')).toBe('a list of records')
    expect(typeOf('slice(entry.products, \'0\')')).toMatch(/^type@args.1: slice takes numbers/)
    expect(typeOf('slice(entry.products)')).toMatch(/^arguments@:/)
    expect(typeOf('includes(product.tags, \'sale\')')).toBe('on/off (true or false)')
    expect(typeOf('includes(entry.scores, 3)')).toBe('on/off (true or false)')
    expect(typeOf('includes(entry.scores, \'3\')')).toMatch(/^type@args.1: includes looks for a number in this list, not text/)
    expect(typeOf('includes(entry.products, product)')).toMatch(/^type@args.0: includes compares text, numbers, dates or on\/off values/)
    expect(typeOf('join(product.tags)')).toBe('text')
    expect(typeOf('join(product.tags, \' · \')')).toBe('text')
    expect(typeOf('join(entry.scores)')).toMatch(/^type@args.0: join takes a list of text, not a list of numbers; format it with formatNumber/)
    expect(typeOf('join(product.tags, 1)')).toMatch(/^type@args.1:/)
  })

  it('math', () => {
    expect(typeOf('min(1, entry.count)')).toBe('a number')
    expect(typeOf('max(entry.scores)')).toBe('a number')
    expect(typeOf('max(product.tags)')).toMatch(/^type@args.0: max takes a list of numbers/)
    expect(typeOf('min(1)')).toMatch(/^arguments@: min takes 2 to 8 numbers or one list of numbers/)
    expect(typeOf('min(1, \'2\')')).toMatch(/^type@args.1:/)
    expect(typeOf('round(entry.count)')).toBe('a number')
    expect(typeOf('round(entry.count, 2)')).toBe('a number')
    for (const fn of ['floor', 'ceil', 'abs']) {
      expect(typeOf(`${fn}(entry.count)`)).toBe('a number')
      expect(typeOf(`${fn}(entry.title)`)).toMatch(/^type@args.0:/)
      expect(typeOf(`${fn}(1, 2)`)).toMatch(/^arguments@:/)
    }
  })
})
