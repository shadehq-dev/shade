import { t } from '@shadestack/expressions'
import { describe, expect, it } from 'vitest'
import type { ComponentLookup } from '../src/components.ts'
import { createExpressionChecker } from '../src/expression.ts'
import v1 from './testing/fixtures/v1.json' with { type: 'json' }
import v2 from './testing/fixtures/v2.json' with { type: 'json' }
import { asNodeTree, expressionsToAst, isNodeTree, migrateTree, migrationChainProblem, MIGRATIONS, readTree, type Migration } from '../src/migrations.ts'
import { SCHEMA_VERSION } from '../src/nodes.ts'
import { pathChecker } from './testing/helpers.ts'
import type { ValidateTreeOptions } from '../src/validate.ts'

/** Every stored version's fixture. Add the old version's fixture here whenever SCHEMA_VERSION is raised. */
const FIXTURES: Record<number, unknown> = { 1: v1, 2: v2 }

const components: ComponentLookup = name => name === 'card'
  ? { props: { title: { type: 'text' }, size: { type: 'choice', choices: ['small', 'large'] } }, slots: { body: { content: 'phrasing' } }, variants: ['raised'], root: 'article' }
  : undefined

const product = t.object({ id: t.text, name: t.text, price: t.money })
/** The types the fixtures' expressions read, as core would give them. */
const expressions = createExpressionChecker({
  entry: t.object({ title: t.text, showProducts: t.boolean, products: t.list(product) }),
  site: t.object({ name: t.text }),
  visitor: t.object({ name: t.optional(t.text) }),
  sources: source => source.source === 'collection:posts' ? t.object({ id: t.text, title: t.text, published: t.date }) : undefined,
  translations: ['greeting.hello']
})

const options = (): ValidateTreeOptions => ({
  components,
  expressions,
  languages: { default: 'nl', others: ['en'] },
  embeds: true,
  visitorRoutes: (plugin, method, route) => plugin === 'newsletter' && method === 'POST' && route === '/subscribe' ? {} : undefined,
  interactions: id => id === 'thanks'
})

/** A version 3 that exists only in this test: the shape of the next migration someone writes. */
const exampleMigration: Migration = {
  from: 2,
  to: 3,
  description: 'Islands are renamed regions',
  migrate: stored => ({ ...stored, version: 3 })
}

describe('the schema versions', () => {
  it('have one unbroken chain of migrations up to the current version', () => {
    expect(migrationChainProblem(MIGRATIONS)).toBeNull()
    expect(SCHEMA_VERSION).toBe(2)
  })

  it('read every stored version\'s fixture as a valid tree of the current version, with the real expression checker', () => {
    for (const [version, fixture] of Object.entries(FIXTURES)) {
      // Version 1's expressions read `product.price` as text; the real types say money, so it is checked by scope only.
      const result = readTree(fixture, version === '1' ? { ...options(), expressions: pathChecker() } : options())
      expect(result, `version ${version}: ${JSON.stringify(result.ok ? '' : result.issues)}`).toMatchObject({ ok: true, tree: { version: SCHEMA_VERSION } })
    }
    expect(Object.keys(FIXTURES).map(Number)).toContain(SCHEMA_VERSION)
  })

  it('notice a version raised without a migration', () => {
    expect(migrationChainProblem(MIGRATIONS, SCHEMA_VERSION + 1)).toMatch(/end at version/)
    expect(migrationChainProblem([...MIGRATIONS, { ...exampleMigration, from: 3, to: 4 }], 4)).toMatch(/from 2 to 3/)
  })
})

describe('the migration from version 1 to 2 (decision 0014)', () => {
  it('parses every { expr } placeholder into the AST, in every place a version 1 tree has one', () => {
    const result = migrateTree(structuredClone(v1))
    expect(result).toMatchObject({ ok: true, from: 1, applied: [MIGRATIONS[0]] })
    if (!result.ok) return
    const text = JSON.stringify(result.tree)
    expect(text).not.toContain('"expr"')
    expect(text).toContain('{"type":"path","root":"entry","keys":["title"]}')
    expect(text).toContain('"key":{"type":"path","root":"product","keys":["id"]}')
  })

  it('converts bindings in attributes, props, conditions, sources, keys and state, and leaves literals as they are', () => {
    const stored = {
      version: 1,
      nodes: [
        { id: 'a', type: 'element', tag: 'a', attributes: { href: { kind: 'binding', expression: { expr: 'entry.url' } }, title: { kind: 'literal', value: { en: 'x' } } } },
        { id: 'c', type: 'component', component: 'card', props: { title: { kind: 'binding', expression: { expr: 'upper(entry.title)' } }, size: { kind: 'literal', value: { expr: 'stays' } } }, slots: { body: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { expr: 'entry.title' } } }] } },
        { id: 'i', type: 'if', condition: { kind: 'binding', expression: { expr: 'a && !b' } }, then: [], else: [] },
        { id: 'e', type: 'each', source: { kind: 'binding', expression: { expr: 'entry.items' } }, item: 'item', key: { expr: 'item.id' }, children: [], empty: [] },
        { id: 's', type: 'slot', name: 'body', fallback: [{ id: 'f', type: 'text', value: { kind: 'binding', expression: { expr: '\'x\' + entry.title' } } }] },
        { id: 'l', type: 'island', render: 'client', state: { open: { type: 'boolean', initial: { kind: 'binding', expression: { expr: 'entry.open' } } } }, children: [] }
      ]
    }
    const before = structuredClone(stored)
    const migrated = expressionsToAst(stored) as unknown as typeof stored
    expect(stored).toEqual(before)
    expect(migrated.version).toBe(2)
    /** What lies at `keys` in node `index` of the migrated tree. */
    const at = (index: number, ...keys: (string | number)[]) => keys.reduce<unknown>((value, key) => (value as Record<string | number, unknown>)[key], migrated.nodes[index])
    expect(at(0, 'attributes', 'href', 'expression')).toEqual({ type: 'path', root: 'entry', keys: ['url'] })
    expect(at(0, 'attributes', 'title')).toEqual({ kind: 'literal', value: { en: 'x' } })
    expect(at(1, 'props', 'title', 'expression')).toEqual({ type: 'call', name: 'upper', args: [{ type: 'path', root: 'entry', keys: ['title'] }] })
    expect(at(1, 'props', 'size')).toEqual({ kind: 'literal', value: { expr: 'stays' } })
    expect(at(1, 'slots', 'body', 0, 'value', 'expression')).toEqual({ type: 'path', root: 'entry', keys: ['title'] })
    expect(at(2, 'condition', 'expression')).toMatchObject({ type: 'binary', operator: '&&' })
    expect(at(3, 'source', 'expression')).toEqual({ type: 'path', root: 'entry', keys: ['items'] })
    expect(at(3, 'key')).toEqual({ type: 'path', root: 'item', keys: ['id'] })
    expect(at(4, 'fallback', 0, 'value', 'expression')).toMatchObject({ type: 'binary', operator: '+' })
    expect(at(5, 'state', 'open', 'initial', 'expression')).toEqual({ type: 'path', root: 'entry', keys: ['open'] })
  })

  it('refuses a version 1 tree whose expression doesn\'t parse, saying where, instead of guessing', () => {
    const stored = { version: 1, nodes: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { expr: 'entry.title = 1' } } }] }
    expect(migrateTree(stored)).toMatchObject({ ok: false, issues: [{ code: 'version', path: 'nodes.0.value.expression', message: expect.stringMatching(/use == to compare/) }] })
    const constructor = { version: 1, nodes: [{ id: 't', type: 'text', value: { kind: 'binding', expression: { expr: 'entry.constructor' } } }] }
    expect(migrateTree(constructor)).toMatchObject({ ok: false, issues: [{ code: 'version', message: expect.stringMatching(/reserved/) }] })
  })

  it('refuses a version 1 expression that isn\'t exactly { expr: text }, saying which key or shape is wrong', () => {
    const text = (expression: unknown) => ({ version: 1, nodes: [{ id: 't', type: 'text', value: { kind: 'binding', expression } }] })
    expect(migrateTree(text({ expr: 'entry.title', extra: 1 }))).toEqual({ ok: false, issues: [{ code: 'version', path: 'nodes.0.value.expression.extra', message: 'Migrating from version 1: A version 1 expression holds only expr, not extra' }] })
    expect(migrateTree(text({ expr: 42 }))).toEqual({ ok: false, issues: [{ code: 'version', path: 'nodes.0.value.expression.expr', message: 'Migrating from version 1: A version 1 expression\'s expr is the formula\'s text, not number' }] })
    expect(migrateTree(text({}))).toMatchObject({ ok: false, issues: [{ path: 'nodes.0.value.expression.expr', message: expect.stringMatching(/not undefined/) }] })
    expect(migrateTree(text('entry.title'))).toMatchObject({ ok: false, issues: [{ path: 'nodes.0.value.expression', message: expect.stringMatching(/is \{ expr: '<formula>' \}, not string/) }] })
    expect(migrateTree(text(['entry.title']))).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/not a list/) }] })
    // Already an AST: version 1 never wrote one, so it isn't guessed to be one.
    expect(migrateTree(text({ type: 'path', root: 'entry', keys: ['title'] }))).toMatchObject({ ok: false, issues: [{ path: 'nodes.0.value.expression.type' }] })
    const each = (key: unknown) => ({ version: 1, nodes: [{ id: 'e', type: 'each', source: { kind: 'binding', expression: { expr: 'entry.items' } }, item: 'item', key, children: [] }] })
    expect(migrateTree(each({ expr: 'item.id', other: true }))).toMatchObject({ ok: false, issues: [{ path: 'nodes.0.key.other' }] })
    expect(migrateTree(each({ expr: 'item.id' }))).toMatchObject({ ok: true })
    // A literal never holds an expression, so its insides are left as they are.
    expect(migrateTree({ version: 1, nodes: [{ id: 't', type: 'text', value: { kind: 'literal', value: { en: 'x' } } }] })).toMatchObject({ ok: true })
  })
})

describe('migrateTree', () => {
  it('runs a later migration on the current version, leaving the stored tree untouched', () => {
    const stored = structuredClone(v2)
    const result = migrateTree(stored, [...MIGRATIONS, exampleMigration], 3)
    expect(result).toMatchObject({ ok: true, from: 2, applied: [exampleMigration] })
    expect(stored).toEqual(v2)
  })

  it('leaves a tree at the current version as it is', () => {
    expect(migrateTree(v2)).toMatchObject({ ok: true, from: 2, applied: [], tree: v2 })
  })

  it('refuses a tree from a newer SHADE, without a version, or not a tree at all', () => {
    expect(migrateTree({ ...v2, version: SCHEMA_VERSION + 1 })).toMatchObject({ ok: false, issues: [{ code: 'version', message: expect.stringMatching(/newer SHADE/) }] })
    expect(migrateTree({ nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree({ version: 1.5, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree({ version: 0, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree([])).toMatchObject({ ok: false })
    expect(migrateTree('tree')).toMatchObject({ ok: false })
  })

  it('refuses a gap in the migrations and a migration that does not give its version', () => {
    expect(migrateTree(v1, [], 2)).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/no migration from version 1 to 2/) }] })
    const broken: Migration = { ...MIGRATIONS[0]!, migrate: tree => tree }
    expect(migrateTree(v1, [broken], 2)).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/did not give version 2/) }] })
  })

  it('refuses an oversized or __proto__-holding input before migrating it', () => {
    const polluted = JSON.parse('{"version":1,"nodes":[],"__proto__":{"polluted":true}}')
    expect(migrateTree(polluted)).toMatchObject({ ok: false, issues: [{ code: 'structure' }] })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('readTree', () => {
  it('validates after migrating, so a migrated tree still passes every check', () => {
    expect(readTree({ ...v1, nodes: [{ id: 'x', type: 'element', tag: 'script' }] }, options())).toMatchObject({ ok: false, issues: [{ code: 'tag' }] })
    // Version 1's `entry.products` is a list of products, and their price is money: the real checker refuses it as text.
    expect(readTree(v1, options())).toMatchObject({ ok: false, issues: [{ code: 'expression', nodeId: 'price', message: expect.stringMatching(/formatMoney/) }] })
  })
})

describe('asNodeTree', () => {
  it('migrates a stored tree of an older version, keeps one it can\'t, and makes anything else an empty tree', () => {
    expect(isNodeTree(v1)).toBe(true)
    expect(asNodeTree(v1)).toMatchObject({ version: SCHEMA_VERSION })
    const current = { version: SCHEMA_VERSION, nodes: [] }
    expect(asNodeTree(current)).toBe(current)
    const broken = { version: 0, nodes: [] }
    expect(asNodeTree(broken)).toBe(broken)
    for (const value of [null, undefined, 'tree', { nodes: [] }, { version: 2, nodes: {} }]) {
      expect(isNodeTree(value)).toBe(false)
      expect(asNodeTree(value)).toEqual({ version: SCHEMA_VERSION, nodes: [] })
    }
  })
})
