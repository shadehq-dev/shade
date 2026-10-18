import { t, type ExpressionType } from '@shadecms/expressions'
import { describe, expect, it } from 'vitest'
import type { ComponentLookup } from './components'
import { createExpressionChecker, EXPECTED, propertyTypes, RESERVED_NAMES, type TypeEnvironment } from './expression'
import type { TreeNode } from './nodes'
import { bound, el, ex, lit, text, tree } from './test-helpers'
import { validateTree, type ValidateTreeOptions } from './validate'
import { VALUE_TYPES } from './values'

/*
 * Bindings checked by the real type checker (`createExpressionChecker`, decision 0061): what each place in the tree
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
    expect(issues([el('p', {}, [text(bound('entry.featured'))])])).toEqual([{ path: 'nodes.0.children.0.value.expression', message: 'Text or a URL (or nothing) is needed here, not on/off (true or false)' }])
  })

  it('lets a text show nothing, but makes a condition decide', () => {
    expect(issues([el('p', {}, [text(bound('entry.subtitle'))])])).toEqual([])
    expect(issues([condition('first(entry.products).stock > 0')])).toMatchObject([{ message: expect.stringMatching(/may be nothing/) }])
    expect(issues([condition('(first(entry.products).stock ?? 0) > 0')])).toEqual([])
  })

  it('types attributes: a URL, a number, an image', () => {
    expect(issues([el('a', { href: bound('entry.website') }, [text('x')])])).toEqual([])
    expect(issues([el('a', { href: bound('\'/products/\' + entry.title') }, [text('x')])])).toEqual([])
    expect(issues([el('a', { href: bound('entry.count') }, [text('x')])])).toMatchObject([{ message: expect.stringMatching(/^A URL or text \(or nothing\) is needed here, not a number/) }])
    expect(issues([el('img', { src: bound('entry.photo'), alt: lit({ en: 'x' }) })])).toEqual([])
    expect(issues([el('img', { src: bound('entry.title'), alt: lit({ en: 'x' }) })])).toMatchObject([{ message: expect.stringMatching(/An image \(or nothing\) is needed here, not text/) }])
    expect(issues([el('ol', { start: bound('entry.count') }, [el('li', {}, [text('x')])])])).toEqual([])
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
