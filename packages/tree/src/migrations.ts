import { inputProblem, type TreeLimits } from './limits'
import { SCHEMA_VERSION } from './nodes'
import { validateTree, type TreeIssue, type ValidateTreeOptions, type ValidateTreeResult } from './validate'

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
 *    hands it a copy anyway).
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

/** Every migration, oldest first. Version 1 is the first format, so there are none yet. */
export const MIGRATIONS: readonly Migration[] = []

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
    tree = migration.migrate(tree)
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
