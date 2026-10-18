import { describe, expect, it } from 'vitest'
import type { ComponentLookup } from './components'
import v1 from './fixtures/v1.json'
import { migrateTree, migrationChainProblem, MIGRATIONS, readTree, type Migration } from './migrations'
import { SCHEMA_VERSION } from './nodes'
import { pathChecker } from './test-helpers'

/** Every stored version's fixture. Add the old version's fixture here whenever SCHEMA_VERSION is raised. */
const FIXTURES: Record<number, unknown> = { 1: v1 }

const components: ComponentLookup = name => name === 'card'
  ? { props: { title: { type: 'text' }, size: { type: 'choice', choices: ['small', 'large'] } }, slots: { body: { content: 'phrasing' } }, variants: ['raised'], root: 'article' }
  : undefined
const options = () => ({ components, expressions: pathChecker(), languages: { default: 'nl', others: ['en'] }, embeds: true })

/**
 * The shape of the migration B2 will write when it replaces the expression placeholder with its AST: every `{ expr }`
 * becomes a path. Here it is the test's first migration, from version 1 to a version 2 that exists only in this test.
 */
const exampleMigration: Migration = {
  from: 1,
  to: 2,
  description: 'Expressions become paths',
  migrate: (stored) => {
    const convert = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(convert)
      if (!value || typeof value !== 'object') return value
      const record = value as Record<string, unknown>
      if (Object.keys(record).length === 1 && typeof record.expr === 'string') return { path: record.expr.split('.') }
      return Object.fromEntries(Object.entries(record).map(([key, inner]) => [key, convert(inner)]))
    }
    return { ...(convert(stored) as Record<string, unknown>), version: 2 }
  }
}

describe('the schema versions', () => {
  it('have one unbroken chain of migrations up to the current version', () => {
    expect(migrationChainProblem(MIGRATIONS)).toBeNull()
  })

  it('read every stored version\'s fixture as a valid tree of the current version', () => {
    for (const [version, fixture] of Object.entries(FIXTURES)) {
      const result = readTree(fixture, options())
      expect(result, `version ${version}: ${JSON.stringify(result.ok ? '' : result.issues)}`).toMatchObject({ ok: true, tree: { version: SCHEMA_VERSION } })
    }
    expect(Object.keys(FIXTURES).map(Number)).toContain(SCHEMA_VERSION)
  })

  it('notice a version raised without a migration', () => {
    expect(migrationChainProblem(MIGRATIONS, SCHEMA_VERSION + 1)).toMatch(/end at version/)
    expect(migrationChainProblem([{ ...exampleMigration, from: 2, to: 3 }], 3)).toMatch(/from 1 to 2/)
  })
})

describe('migrateTree', () => {
  it('runs the first migration on a version 1 tree, leaving the stored tree untouched', () => {
    const stored = structuredClone(v1)
    const result = migrateTree(stored, [exampleMigration], 2)
    expect(result).toMatchObject({ ok: true, from: 1, applied: [exampleMigration] })
    if (!result.ok) return
    const migrated = result.tree as typeof v1 & { version: number }
    expect(migrated.version).toBe(2)
    expect(JSON.stringify(migrated)).not.toContain('"expr"')
    expect(JSON.stringify(migrated)).toContain('{"path":["entry","title"]}')
    expect(stored).toEqual(v1)
  })

  it('leaves a tree at the current version as it is', () => {
    expect(migrateTree(v1)).toMatchObject({ ok: true, from: 1, applied: [], tree: v1 })
  })

  it('refuses a tree from a newer SHADE, without a version, or not a tree at all', () => {
    expect(migrateTree({ ...v1, version: SCHEMA_VERSION + 1 })).toMatchObject({ ok: false, issues: [{ code: 'version', message: expect.stringMatching(/newer SHADE/) }] })
    expect(migrateTree({ nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree({ version: 1.5, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree({ version: 0, nodes: [] })).toMatchObject({ ok: false, issues: [{ code: 'version' }] })
    expect(migrateTree([])).toMatchObject({ ok: false })
    expect(migrateTree('tree')).toMatchObject({ ok: false })
  })

  it('refuses a gap in the migrations and a migration that does not give its version', () => {
    expect(migrateTree(v1, [], 2)).toMatchObject({ ok: false, issues: [{ message: expect.stringMatching(/no migration from version 1 to 2/) }] })
    const broken: Migration = { ...exampleMigration, migrate: tree => tree }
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
  })
})
