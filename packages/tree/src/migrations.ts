import { isRecord, parseFormula } from '@shadestack/expressions'
import { inputProblem, type TreeLimits } from './limits.ts'
import { emptyTree, SCHEMA_VERSION, type NodeTree } from './nodes.ts'
import { validateTree, type TreeIssue, type ValidateTreeOptions, type ValidateTreeResult } from './validate.ts'

/*
 * Schema versions (editor plan rule 6): every change to the tree's format raises `SCHEMA_VERSION` and adds a
 * migration from the version before, so a stored tree from any earlier SHADE still opens and no site is ever rebuilt
 * by hand. Trees are migrated when they are read (`readTree`), and saved at the current version.
 *
 * Writing one:
 * 1. Raise `SCHEMA_VERSION` in nodes.ts and change the types and schemas there.
 * 2. Add `{ from: n, to: n + 1, description, migrate }` at the end of `MIGRATIONS`. `migrate` takes the tree as it was
 *    stored at version `n` (plain JSON: the old types are gone, so it reads it as `unknown`) and returns it at `n + 1`,
 *    `version` included. It is pure: no clock, no randomness, no lookups, and it never changes its input (`migrateTree`
 *    hands it a copy anyway). A stored tree it can't convert makes it throw a `MigrationError`, which `migrateTree`
 *    returns as an issue: a tree is never changed into something it didn't say.
 * 3. Keep `fixtures/v1.json` and add a fixture of the old version to the test: every fixture must still migrate and
 *    validate (`migrations.test.ts`), and the test fails when the version is raised without a migration.
 */

/** One step from version `from` to `to` (always `from + 1`). */
export interface Migration {
  from: number
  to: number
  /** What changed, in a sentence, for the migration's log. */
  description: string
  migrate: (tree: Record<string, unknown>) => Record<string, unknown>
}

/** Why a stored tree can't be migrated, and where (a dotted path, as `TreeIssue` has it). */
export class MigrationError extends Error {
  readonly path: string
  constructor(path: string, message: string) {
    super(message)
    this.path = path
  }
}

/**
 * Version 1 to 2 (decision 0014): every expression placeholder `{ expr }` (in a binding, and an Each's key) is parsed
 * with the formula bar's grammar into the AST. One that doesn't parse stops the migration with its problem. Islands
 * and elements gain nothing: version 1 had no events. Walks the version 1 node shapes, never a literal's insides, so a
 * literal that happens to look like a placeholder stays as it is.
 */
export function expressionsToAst(stored: Record<string, unknown>): Record<string, unknown> {
  // Version 1 stored exactly `{ expr: '<formula>' }` here; anything else is not something it wrote, and is not guessed at.
  const expression = (value: unknown, path: string): unknown => {
    if (!isRecord(value)) throw new MigrationError(path, 'A version 1 expression is { expr: \'<formula>\' }, not ' + (Array.isArray(value) ? 'a list' : value === null ? 'null' : typeof value))
    const extra = Object.keys(value).find(key => key !== 'expr')
    if (extra !== undefined) throw new MigrationError(`${path}.${extra}`, `A version 1 expression holds only expr, not ${extra.slice(0, 40)}`)
    if (typeof value.expr !== 'string') throw new MigrationError(`${path}.expr`, `A version 1 expression's expr is the formula's text, not ${Array.isArray(value.expr) ? 'a list' : value.expr === null ? 'null' : typeof value.expr}`)
    const parsed = parseFormula(value.expr)
    if (!parsed.ok) throw new MigrationError(path, `The expression "${value.expr.slice(0, 80)}" can't be read: ${parsed.problem.message}`)
    return parsed.expression
  }
  const bound = (value: unknown, path: string): unknown =>
    isRecord(value) && value.kind === 'binding' ? { ...value, expression: expression(value.expression, `${path}.expression`) } : value
  const each = (record: unknown, path: string, convert: (value: unknown, path: string) => unknown): unknown =>
    isRecord(record) ? Object.fromEntries(Object.entries(record).map(([key, value]) => [key, convert(value, `${path}.${key}`)])) : record

  const convertNode = (node: unknown, path: string): unknown => {
    if (!isRecord(node)) return node
    const out: Record<string, unknown> = { ...node }
    const lists = (key: string) => {
      if (Array.isArray(node[key])) out[key] = (node[key] as unknown[]).map((child, index) => convertNode(child, `${path}.${key}.${index}`))
    }
    switch (node.type) {
      case 'element':
        if (Object.hasOwn(node, 'attributes')) out.attributes = each(node.attributes, `${path}.attributes`, bound)
        lists('children')
        break
      case 'text':
        out.value = bound(node.value, `${path}.value`)
        break
      case 'component':
        if (Object.hasOwn(node, 'props')) out.props = each(node.props, `${path}.props`, bound)
        if (isRecord(node.slots)) {
          out.slots = Object.fromEntries(Object.entries(node.slots).map(([name, nodes]) => [
            name,
            Array.isArray(nodes) ? nodes.map((child, index) => convertNode(child, `${path}.slots.${name}.${index}`)) : nodes
          ]))
        }
        break
      case 'if':
        out.condition = bound(node.condition, `${path}.condition`)
        lists('then')
        lists('else')
        break
      case 'each':
        out.source = bound(node.source, `${path}.source`)
        out.key = expression(node.key, `${path}.key`)
        lists('children')
        lists('empty')
        break
      case 'slot':
        lists('fallback')
        break
      case 'island':
        if (Object.hasOwn(node, 'state')) out.state = each(node.state, `${path}.state`, (declaration, at) => isRecord(declaration) ? { ...declaration, initial: bound(declaration.initial, `${at}.initial`) } : declaration)
        lists('children')
        break
      default:
    }
    return out
  }

  const nodes = Array.isArray(stored.nodes) ? stored.nodes.map((node, index) => convertNode(node, `nodes.${index}`)) : stored.nodes
  return { ...stored, nodes, version: 2 }
}

/** Every migration, oldest first. */
export const MIGRATIONS: readonly Migration[] = [
  { from: 1, to: 2, description: 'Expressions become the expressions\' AST (decision 0014); elements in client islands may answer events', migrate: expressionsToAst }
]

export type MigrateTreeResult
  = | { ok: true, tree: unknown, from: number, applied: readonly Migration[] }
    | { ok: false, issues: TreeIssue[] }

/** Why `migrations` aren't one unbroken chain ending at `target`, or null. */
export function migrationChainProblem(migrations: readonly Migration[], target: number = SCHEMA_VERSION): string | null {
  let version = 1
  for (const migration of migrations) {
    if (migration.from !== version || migration.to !== version + 1) return `Expected a migration from ${version} to ${version + 1}, found ${migration.from} to ${migration.to}`
    version = migration.to
  }
  return version === target ? null : `The migrations end at version ${version}, but the schema is at version ${target}`
}

const failed = (path: string, message: string): MigrateTreeResult => ({ ok: false, issues: [{ code: 'version', path, message }] })

/**
 * Brings a stored tree up to `target` (default the current version) by running each migration after its version in
 * order. Refuses a tree without a whole-number version, one written by a newer SHADE, and a migration that doesn't
 * give the version it promises. The result still has to pass `validateTree` (`readTree` does both).
 */
export function migrateTree(input: unknown, migrations: readonly Migration[] = MIGRATIONS, target: number = SCHEMA_VERSION, limits: TreeLimits = {}): MigrateTreeResult {
  const raw = inputProblem(input, limits)
  if (raw) return { ok: false, issues: [{ ...raw, path: '' }] }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return failed('', 'A tree is an object with a version and its nodes')
  const from = (input as { version?: unknown }).version
  if (typeof from !== 'number' || !Number.isInteger(from) || from < 1) return failed('version', 'A tree needs its version: a whole number from 1')
  if (from > target) return failed('version', `This tree was written by a newer SHADE (version ${from}; this one reads up to ${target})`)
  let tree = structuredClone(input) as Record<string, unknown>
  const applied: Migration[] = []
  for (let version = from; version < target; version++) {
    const migration = migrations.find(candidate => candidate.from === version)
    if (!migration || migration.to !== version + 1) return failed('version', `There is no migration from version ${version} to ${version + 1}`)
    try {
      tree = migration.migrate(tree)
    } catch (error) {
      if (error instanceof MigrationError) return { ok: false, issues: [{ code: 'version', path: error.path, message: `Migrating from version ${version}: ${error.message}` }] }
      throw error
    }
    if (tree?.version !== migration.to) return failed('version', `The migration from ${version} did not give version ${migration.to}`)
    applied.push(migration)
  }
  return { ok: true, tree, from, applied }
}

/** A stored tree of any version, migrated to the current one and validated: what reading a tree from storage does. */
export function readTree(input: unknown, options: ValidateTreeOptions & { migrations?: readonly Migration[] } = {}): ValidateTreeResult {
  const migrated = migrateTree(input, options.migrations ?? MIGRATIONS, SCHEMA_VERSION, options)
  if (!migrated.ok) return migrated
  return validateTree(migrated.tree, options)
}

/** Whether a value has a stored node tree's shape (`{ version, nodes }`), of any version; its content isn't checked. */
export function isNodeTree(value: unknown): value is NodeTree {
  return isRecord(value) && typeof value.version === 'number' && Array.isArray(value.nodes)
}

/**
 * A stored value as a node tree, for showing it (a version's outline, a comparison): a tree of an older schema version
 * migrated (one that can't be stays as it is, and the next save refuses it), and anything else (nothing, a value that
 * isn't a tree) as an empty one. Never checks the content: `readTree` does that.
 */
export function asNodeTree(value: unknown): NodeTree {
  if (!isNodeTree(value)) return emptyTree()
  if (value.version === SCHEMA_VERSION) return value
  const migrated = migrateTree(value)
  return migrated.ok && isNodeTree(migrated.tree) ? migrated.tree : value
}
