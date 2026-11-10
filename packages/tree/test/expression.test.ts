import { binary, conditional, lit as literal, path, t, type Expression, type ExpressionType } from '@shadestack/expressions'
import { describe, expect, it } from 'vitest'
import type { ComponentLookup } from '../src/components.ts'
import { createExpressionChecker, EXPECTED, propertyTypes, RESERVED_NAMES, type Scope, type TypeEnvironment } from '../src/expression.ts'
import { DEFAULT_MAX_DEPTH, DEFAULT_MAX_EXPRESSION_PARTS, DEFAULT_MAX_NODES } from '../src/limits.ts'
import type { TreeNode } from '../src/nodes.ts'
import { bound, el, ex, lit, text, tree } from './testing/helpers.ts'
import { validateTree, type ValidateTreeOptions } from '../src/validate.ts'
import { VALUE_TYPES } from '../src/values.ts'

/*
 * Bindings checked by the real type checker (`createExpressionChecker`, decision 0014): what each place in the tree
 * expects, the types of every name in scope, and issues that point into the expression.
 */

const product = t.object({ id: t.text, name: t.text, price: t.money, stock: t.number, url: t.url })
const environment: TypeEnvironment = {
  entry: t.object({ title: t.text, subtitle: t.optional(t.text), featured: t.boolean, count: t.number, published: t.date, products: t.list(product), website: t.url, photo: t.image, body: t.richtext, link: t.link }),
  site: t.object({ name: t.text }),
  visitor: t.object({ name: t.optional(t.text), points: t.number }),
  sources: source => source.source === 'collection:posts' ? t.object({ id: t.text, title: t.text }) : undefined,
  translations: ['cart.empty']
}
const options = (extra: ValidateTreeOptions = {}): ValidateTreeOptions => ({ expressions: createExpressionChecker(environment), ...extra })

function issues(nodes: TreeNode[], extra: ValidateTreeOptions = {}) {
  const result = validateTree(tree(...nodes), options(extra))
  return result.ok ? [] : result.issues.map(issue => ({ path: issue.path, message: issue.message }))
}

const condition = (formula: string): TreeNode => ({ id: 'if', type: 'if', condition: bound(formula), then: [text('x')] })
/** An Each over a formula's list, or over a data source written in the tree. */
const loop = (source: string | { source: string }, children: TreeNode[], index?: string): TreeNode => ({
  id: 'each',
  type: 'each',
  source: typeof source === 'string' ? bound(source) : lit(source),
  item: 'item',
  ...(index ? { index } : {}),
  key: ex('item.id'),
  children
})

describe('createExpressionChecker: what each place expects', () => {
  it('maps every value type of the tree to what it accepts', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...VALUE_TYPES].sort())
  })

  it('refuses a text where a toggle is expected, and the other way around', () => {
    expect(issues([condition('entry.title')])).toEqual([{ path: 'nodes.0.condition.expression', message: 'On/off (true or false) is needed here, not text' }])
    expect(issues([condition('entry.featured')])).toEqual([])
    expect(issues([el('p', {}, [text(bound('entry.featured'))])])).toEqual([{ path: 'nodes.0.children.0.value.expression', message: 'Text, a URL or rich text (or nothing) is needed here, not on/off (true or false)' }])
  })

  it('lets a text show nothing, but makes a condition decide', () => {
    expect(issues([el('p', {}, [text(bound('entry.subtitle'))])])).toEqual([])
    expect(issues([condition('first(entry.products).stock > 0')])).toMatchObject([{ message: expect.stringMatching(/may be nothing/) }])
    expect(issues([condition('(first(entry.products).stock ?? 0) > 0')])).toEqual([])
  })

  it('types attributes: a URL, a number, an image', () => {
    expect(issues([el('a', { href: bound('entry.website') }, [text('x')])])).toEqual([])
    expect(issues([el('a', { href: bound('\'/products/\' + entry.title') }, [text('x')])])).toEqual([])
    expect(issues([el('a', { href: bound('entry.count') }, [text('x')])])).toMatchObject([{ message: expect.stringMatching(/^A URL, text, a link or an image \(or nothing\) is needed here, not a number/) }])
    // A link field or a media library image where a URL goes: its address, resolved and checked when rendered (B4).
    expect(issues([el('a', { href: bound('entry.link') }, [text('x')])])).toEqual([])
    expect(issues([el('a', { href: bound('entry.photo') }, [text('x')])])).toEqual([])
    expect(issues([el('img', { src: bound('entry.photo'), alt: lit({ en: 'x' }) })])).toEqual([])
    expect(issues([el('img', { src: bound('entry.title'), alt: lit({ en: 'x' }) })])).toMatchObject([{ message: expect.stringMatching(/An image \(or nothing\) is needed here, not text/) }])
    expect(issues([el('ol', { start: bound('entry.count') }, [el('li', {}, [text('x')])])])).toEqual([])
  })

  it('lets a text node show rich text, and no other place that takes text', () => {
    expect(issues([el('div', {}, [text(bound('entry.body'))])])).toEqual([])
    expect(issues([el('p', { title: bound('entry.body') }, [text('x')])])).toMatchObject([{ message: expect.stringMatching(/^Text or a URL \(or nothing\) is needed here, not rich text/) }])
  })

  it('points an issue into the expression', () => {
    expect(issues([el('p', {}, [text(bound('upper(entry.titel)'))])])).toEqual([{ path: 'nodes.0.children.0.value.expression.args.0', message: 'entry has no field titel; did you mean title?' }])
    expect(issues([el('p', {}, [text(bound('\'Total: \' + entry.count'))])])).toEqual([{ path: 'nodes.0.children.0.value.expression', message: '+ adds two numbers or joins two texts, not text and a number; format it with formatNumber(…)' }])
    expect(issues([el('p', {}, [text(bound('translate(\'cart.gone\')'))])])).toEqual([{ path: 'nodes.0.children.0.value.expression.args.0', message: 'The site has no translation cart.gone' }])
  })

  it('refuses a stored expression that is not one before checking it', () => {
    const stored = { id: 't', type: 'text', value: { kind: 'binding', expression: { type: 'path', root: 'constructor', keys: [] } } }
    expect(validateTree({ version: 2, nodes: [stored] }, options())).toMatchObject({ ok: false, issues: [{ code: 'structure', path: 'nodes.0.value.expression.root' }] })
    const placeholder = { id: 't', type: 'text', value: { kind: 'binding', expression: { expr: 'entry.title' } } }
    expect(validateTree({ version: 2, nodes: [placeholder] }, options())).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
  })
})

describe('createExpressionChecker: the scope', () => {
  it('reads the visitor only inside a server island, and says why elsewhere', () => {
    const greeting = el('p', {}, [text(bound('visitor.name'))])
    expect(issues([greeting])).toEqual([{ path: 'nodes.0.children.0.value.expression', message: 'The visitor\'s data is only available inside a server island (a client island\'s content reaches the browser as it is)' }])
    expect(issues([{ id: 's', type: 'island', render: 'server', children: [greeting] }])).toEqual([])
    expect(issues([{ id: 'c', type: 'island', render: 'client', children: [greeting] }])).toHaveLength(1)
  })

  it('types a client island\'s state from its declarations', () => {
    const island = (children: TreeNode[]): TreeNode => ({ id: 'c', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: lit(false) }, count: { type: 'number', initial: lit(0) }, tags: { type: 'list', items: 'text', initial: lit([]) } }, children })
    expect(issues([island([condition('state.open')])])).toEqual([])
    expect(issues([island([el('p', {}, [text(bound('formatNumber(state.count)'))])])])).toEqual([])
    expect(issues([island([el('p', {}, [text(bound('join(state.tags)'))])])])).toEqual([])
    expect(issues([island([el('p', {}, [text(bound('state.count'))])])])).toMatchObject([{ message: expect.stringMatching(/formatNumber/) }])
    expect(issues([island([el('p', {}, [text(bound('state.opn'))])])])).toMatchObject([{ message: 'state has no field opn; did you mean open?' }])
    expect(issues([condition('state.open')])).toMatchObject([{ message: 'State is only available inside a client island' }])
  })

  it('types a loop\'s item from the list it goes over, or from its data source', () => {
    expect(issues([el('ul', {}, [loop('entry.products', [el('li', {}, [text(bound('item.name'))])])])])).toEqual([])
    expect(issues([el('ul', {}, [loop('entry.products', [el('li', {}, [text(bound('formatMoney(item.price)'))])])])])).toEqual([])
    expect(issues([el('ul', {}, [loop('entry.products', [el('li', {}, [text(bound('item.colour'))])])])])).toMatchObject([{ message: 'item has no field colour' }])
    expect(issues([el('ul', {}, [loop({ source: 'collection:posts' }, [el('li', {}, [text(bound('item.title'))])])])])).toEqual([])
    expect(issues([el('ul', {}, [loop({ source: 'collection:gone' }, [el('li', {}, [text(bound('item.title'))])])])])).toMatchObject([{ path: 'nodes.0.children.0.key', message: 'The data source collection:gone is not known, so item can\'t be read' }, { message: expect.stringMatching(/not known/) }])
    expect(issues([el('ul', {}, [loop('entry.title', [])])])).toMatchObject([{ path: 'nodes.0.children.0.source.expression', message: expect.stringMatching(/A list or a data source \(or nothing\) is needed here, not text/) }, { path: 'nodes.0.children.0.key', message: expect.stringMatching(/has a problem of its own/) }])
  })

  it('types an index as a number, and accepts a number or text as a key', () => {
    expect(issues([el('ul', {}, [loop('entry.products', [el('li', {}, [text(bound('formatNumber(position + 1)'))])], 'position')])])).toEqual([])
    const byStock: TreeNode = { id: 'each', type: 'each', source: bound('entry.products'), item: 'item', key: ex('item.stock'), children: [] }
    expect(issues([byStock])).toEqual([])
    const byPrice: TreeNode = { id: 'each', type: 'each', source: bound('entry.products'), item: 'item', key: ex('item.price'), children: [] }
    expect(issues([byPrice])).toMatchObject([{ path: 'nodes.0.key', message: expect.stringMatching(/^Text, a URL or a number is needed here, not an amount of money/) }])
  })

  it('reads a component\'s own properties in its tree, typed from its interface', () => {
    const props = propertyTypes({ title: { type: 'text' }, wide: { type: 'toggle' }, feed: { type: 'source' }, size: { type: 'choice' } }, { feed: t.object({ id: t.text, title: t.text }) })
    const component = (nodes: TreeNode[]) => validateTree(tree(...nodes), { kind: 'component', expressions: createExpressionChecker({ ...environment, props }) })
    expect(component([condition('props.wide')])).toMatchObject({ ok: true })
    expect(component([el('h2', {}, [text(bound('props.title'))])])).toMatchObject({ ok: true })
    expect(component([el('ul', {}, [loop('props.feed', [el('li', {}, [text(bound('item.title'))])])])])).toMatchObject({ ok: true })
    expect(component([condition('props.title')])).toMatchObject({ ok: false })
    expect(issues([condition('props.wide')])).toMatchObject([{ message: 'props are only available in a component\'s own tree' }])
  })

  it('reads nothing from data it wasn\'t given the types of: deny by default', () => {
    const bare = createExpressionChecker()
    expect(validateTree(tree(el('p', {}, [text(bound('entry.title'))])), { expressions: bare })).toMatchObject({ ok: false, issues: [{ message: 'entry has no field title' }] })
    expect(validateTree(tree(el('p', {}, [text(bound('translate(\'cart.empty\')'))])), { expressions: bare })).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/no translation keys were given/) }] })
  })
})

describe('names a loop may not take', () => {
  it('include JavaScript\'s reserved words and event, so an item can be a variable in compiled template code', () => {
    for (const name of ['new', 'this', 'class', 'delete', 'event', 'window', 'constructor']) expect(RESERVED_NAMES, name).toContain(name)
    const each: TreeNode = { id: 'e', type: 'each', source: bound('entry.products'), item: 'new', key: ex('entry.title'), children: [] }
    expect(issues([each])).toMatchObject([{ path: 'nodes.0.item', message: expect.stringMatching(/already in use/) }])
  })
})

describe('propertyTypes', () => {
  it('types every property kind', () => {
    const types = propertyTypes({ a: { type: 'text' }, b: { type: 'richtext' }, c: { type: 'number' }, d: { type: 'toggle' }, e: { type: 'choice' }, f: { type: 'link' }, g: { type: 'image' }, h: { type: 'source' }, i: { type: 'class' } })
    const expected: Record<string, ExpressionType> = { a: t.text, b: t.richtext, c: t.number, d: t.boolean, e: t.text, f: t.link, g: t.image, h: t.source(t.object({})), i: t.text }
    expect(types).toEqual(t.object(expected))
  })
})

describe('components and bindings', () => {
  it('check a bound property with the type it takes', () => {
    const lookup: ComponentLookup = name => name === 'card' ? { props: { title: { type: 'text' }, wide: { type: 'toggle' } }, slots: {} } : undefined
    const card = (props: Record<string, ReturnType<typeof bound>>): TreeNode => ({ id: 'card', type: 'component', component: 'card', props })
    expect(issues([card({ title: bound('entry.title'), wide: bound('entry.featured') })], { components: lookup })).toEqual([])
    expect(issues([card({ wide: bound('entry.title') })], { components: lookup })).toMatchObject([{ path: 'nodes.0.props.wide.expression', message: 'On/off (true or false) is needed here, not text' }])
  })
})

describe('createExpressionChecker: known URLs', () => {
  it('refuses a bound URL whose text is known when saved and is off the attribute\'s allow-list', () => {
    const link = (formula: string) => issues([el('a', { href: bound(formula) }, [text('x')])])
    expect(link('\'javascript:alert(1)\'')).toEqual([{ path: 'nodes.0.attributes.href.expression', message: expect.stringMatching(/javascript: are not allowed/) }])
    expect(link('entry.featured ? \'/a\' : \'data:text/html,x\'')).toMatchObject([{ path: 'nodes.0.attributes.href.expression.else' }])
    expect(link('entry.subtitle ?? \'vbscript:x\'')).toMatchObject([{ path: 'nodes.0.attributes.href.expression.right' }])
    expect(link('\'javascript:\' + entry.title')).toMatchObject([{ path: 'nodes.0.attributes.href.expression.left' }])
    expect(link('\'java\' + \'script:alert(1)\'')).toMatchObject([{ path: 'nodes.0.attributes.href.expression', message: expect.stringMatching(/javascript: are not allowed/) }])
    expect(link('\'java\\tscript:x\'')).toMatchObject([{ message: expect.stringMatching(/spaces, control characters or backslashes/) }])
    expect(link('\'//evil.example\'')).toMatchObject([{ message: expect.stringMatching(/must start with a scheme/) }])
    // What depends on data is checked when it runs (the runtime's url).
    expect(link('entry.subtitle ?? \'/\'')).toEqual([])
    expect(link('\'mailto:\' + entry.title')).toEqual([])
    expect(link('\'https://example.com/\' + entry.title')).toEqual([])
  })

  it('uses each attribute\'s own schemes, and links\' for a link property', () => {
    expect(issues([el('video', { controls: lit(true), src: bound('\'http://example.com/a.mp4\'') })])).toMatchObject([{ path: 'nodes.0.attributes.src.expression', message: expect.stringMatching(/http: are not allowed/) }])
    expect(issues([el('video', { controls: lit(true), src: bound('\'https://example.com/a.mp4\'') })])).toEqual([])
    expect(issues([el('blockquote', { cite: bound('\'mailto:a@example.com\'') })])).toMatchObject([{ message: expect.stringMatching(/mailto: are not allowed/) }])
    const lookup: ComponentLookup = name => name === 'card' ? { props: { link: { type: 'link' } }, slots: {} } : undefined
    const card: TreeNode = { id: 'card', type: 'component', component: 'card', props: { link: bound('\'javascript:alert(1)\'') } }
    expect(issues([card], { components: lookup })).toMatchObject([{ path: 'nodes.0.props.link.expression', message: expect.stringMatching(/javascript: are not allowed/) }])
  })
})

describe('validateTree: the work of checking expressions', () => {
  /** A balanced ternary over `entry.count > n` tests, `levels` deep, giving the entry's products. */
  const products = (levels: number): Expression => levels === 0
    ? path('entry', 'products')
    : conditional(binary('>', path('entry', 'count'), literal(levels)), products(levels - 1), products(levels - 1))

  /** `depth` nested loops, each over `over`, holding `texts` bindings of the innermost item at the bottom. */
  function nestedLoops(depth: number, over: Expression, texts: number): TreeNode {
    // Paragraphs of at most 1,000 texts, the most one list holds.
    let inner: TreeNode[] = Array.from({ length: Math.ceil(texts / 1000) }, (_, p) => el('p', {}, Array.from({ length: Math.min(1000, texts - p * 1000) }, (_, index) => text(bound(`item${depth - 1}.name`), `t${p}-${index}`)), `p${p}`))
    for (let level = depth - 1; level >= 0; level--) {
      inner = [{ id: `each${level}`, type: 'each', source: { kind: 'binding', expression: over }, item: `item${level}`, key: ex(`item${level}.id`), children: inner }]
    }
    return inner[0]!
  }

  it('types each loop\'s item once: a tree at the node and depth limits, loops nested in loops, is checked in time', () => {
    const over = products(5)
    const depth = 55
    const page = tree(nestedLoops(depth, over, DEFAULT_MAX_NODES - depth - 5))
    expect(depth + 2).toBeLessThanOrEqual(DEFAULT_MAX_DEPTH)
    const started = performance.now()
    const result = validateTree(page, options())
    const took = performance.now() - started
    expect(result.ok ? [] : result.issues.slice(0, 3)).toEqual([])
    // Typed again for every binding under it, the loops' expressions took 29 seconds here; typed once, well under one.
    expect(took).toBeLessThan(3000)
  })

  it('types a loop\'s item in the scope where its Each stands, and once per loop', () => {
    let calls = 0
    const checker = createExpressionChecker(environment)
    const counting: typeof checker = (expression, place) => {
      calls++
      return checker(expression, place)
    }
    const page = tree(nestedLoops(3, path('entry', 'products'), 50))
    expect(validateTree(page, options({ expressions: counting }))).toMatchObject({ ok: true })
    // Three sources, three keys and fifty texts: each checked once by validateTree.
    expect(calls).toBe(56)
    // A loop over state outside any client island has no item, though a binding reading it stands inside one.
    const outside: Scope = { roots: ['entry', 'site'], items: [], state: [] }
    const overState = { name: 'item', nodeId: 'e', from: { kind: 'binding' as const, expression: path('state', 'tags') }, scope: outside }
    const inside: Scope = { roots: ['entry', 'site', 'state'], items: [overState], state: [{ name: 'tags', type: 'list' }] }
    expect(checker(path('item'), { expected: 'text', scope: inside })).toMatchObject([{ message: expect.stringMatching(/has a problem of its own/) }])
  })

  it('refuses a tree whose expressions together pass the budget, once, and checks no more of them', () => {
    const many = tree(el('div', {}, Array.from({ length: 30 }, (_, index) => el('p', {}, [text(bound('upper(entry.title) + lower(site.name)'))], `p${index}`))))
    expect(validateTree(many, options())).toMatchObject({ ok: true })
    const result = validateTree(many, options({ maxExpressionParts: 50 }))
    expect(result).toMatchObject({ ok: false, issues: [{ code: 'too-large', message: 'A tree\'s expressions may have at most 50 parts together' }] })
    expect(result.ok ? 0 : result.issues.length).toBe(1)
    expect(DEFAULT_MAX_EXPRESSION_PARTS).toBe(50_000)
  })
})
