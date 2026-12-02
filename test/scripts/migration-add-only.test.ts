import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  addedSince, addOnlyProblems, compareVersions, contractRelease, lastReleaseTag, migrationFolders, migrationProblems, statementProblems
} from '../../scripts/migration-add-only.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'shade-add-only-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const reasons = (sql: string) => statementProblems(sql).map(problem => problem.reason)

/* A release's migrations only add (decision 0004 point 6): old code keeps serving while the new admin migrates. */
describe('what a migration may do (pnpm migrations:add-only)', () => {
  it('lets through what only adds', () => {
    expect(reasons([
      'CREATE TABLE "a" ("id" text PRIMARY KEY NOT NULL, "n" integer NOT NULL, CONSTRAINT "a_n" CHECK ("n" > 0));',
      'CREATE UNIQUE INDEX "a_n_unique" ON "a" ("n");',
      'ALTER TABLE "a" ADD COLUMN "note" text;',
      'ALTER TABLE "b" ADD COLUMN "count" integer DEFAULT 0 NOT NULL;',
      'ALTER TABLE "b" ADD COLUMN "id2" text GENERATED ALWAYS AS (id) STORED NOT NULL;',
      'ALTER TABLE "b" DROP CONSTRAINT "b_old";',
      'ALTER TABLE "b" ALTER COLUMN "x" DROP NOT NULL;',
      'ALTER TABLE "b" RENAME CONSTRAINT "b_pkey" TO "c_pkey";',
      'CREATE INDEX "b_x" ON "b" ("x");',
      'DROP INDEX "b_y";',
      'ALTER TYPE "kind" ADD VALUE \'new\';',
      '-- DROP TABLE "z"; is only said here\nSELECT 1;'
    ].join('\n--> statement-breakpoint\n'))).toEqual([])
  })

  it('flags a drop, a rename, a type change, NOT NULL without a default and a constraint old writes would break', () => {
    expect(reasons('DROP TABLE "a";')).toEqual(['drops a table'])
    expect(reasons('ALTER TABLE "a" DROP COLUMN "x";')).toEqual(['drops a column'])
    expect(reasons('ALTER TABLE IF EXISTS ONLY public."a" DROP "x";')).toEqual(['drops a column'])
    expect(reasons('ALTER TABLE "a" RENAME TO "b";')).toEqual(['renames a table or a column'])
    expect(reasons('ALTER TABLE "feature_switches" RENAME COLUMN "x" TO "y";')).toEqual(['renames a table or a column'])
    expect(reasons('ALTER TABLE "a" ALTER COLUMN "x" SET DATA TYPE integer;')).toEqual(['changes a column\'s type'])
    expect(reasons('ALTER TABLE "a" ALTER COLUMN "x" TYPE integer USING x::integer;')).toEqual(['changes a column\'s type'])
    expect(reasons('ALTER TABLE "a" ALTER COLUMN "x" SET NOT NULL;')).toEqual(['adds NOT NULL to an existing column'])
    expect(reasons('ALTER TABLE "a" ALTER COLUMN "x" DROP DEFAULT;')).toEqual(['drops a column\'s default'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text NOT NULL;')).toEqual(['adds a NOT NULL column without a default'])
    expect(reasons('ALTER TABLE "a" ADD CONSTRAINT "a_x" CHECK ("x" > 0);')).toEqual(['adds a constraint to an existing table'])
    expect(reasons('ALTER TABLE "a" ADD CONSTRAINT "a_x" FOREIGN KEY ("x") REFERENCES "b" ("id");')).toEqual(['adds a constraint to an existing table'])
    expect(reasons('CREATE UNIQUE INDEX "a_x" ON "a" ("x");')).toEqual(['adds a unique index to an existing table'])
    expect(reasons('DROP TYPE "kind";')).toEqual(['drops a type'])
    expect(reasons('ALTER TYPE "kind" RENAME VALUE \'a\' TO \'b\';')).toEqual(['renames a type or an enum value'])
  })

  it('reads every clause of a statement and leaves what the migration creates itself alone', () => {
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text, DROP COLUMN "y", ALTER COLUMN "z" SET DEFAULT \'a,b\';')).toEqual(['drops a column'])
    expect(reasons('CREATE TABLE "n" ("id" text);\nALTER TABLE "n" ADD COLUMN "x" text NOT NULL;\nALTER TABLE "n" ADD CONSTRAINT "c" CHECK (true);')).toEqual([])
  })

  it('lets a contract step through when it names a release that is out, and says why otherwise', () => {
    const drop = 'ALTER TABLE "a" DROP COLUMN "old";'
    expect(contractRelease(`-- contract: 0.3.0 stopped reading a.old\n${drop}`)).toBe('0.3.0')
    expect(contractRelease(`-- Contract: v1.2.3\n${drop}`)).toBe('1.2.3')
    expect(contractRelease(`-- a.old is going\n${drop}`)).toBeNull()
    expect(migrationProblems('0050_x.sql', `-- contract: 0.3.0 stopped reading a.old\n${drop}`, '0.3.0')).toEqual([])
    expect(migrationProblems('0050_x.sql', drop, '0.3.0')[0]).toContain('0050_x.sql: drops a column (ALTER TABLE "a" DROP COLUMN "old");')
    expect(migrationProblems('0050_x.sql', `-- contract: 0.4.0\n${drop}`, '0.3.0')[0]).toContain('names 0.4.0, which is not released (the newest tag is v0.3.0)')
    expect(migrationProblems('0051_y.sql', '-- Only adds.\nALTER TABLE "a" ADD COLUMN "x" text;', '0.3.0')).toEqual([])
  })

  it('compares versions as numbers', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
  })
})

function git(cwd: string, ...args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`)
}

/** A repository laid out as core's is: `shade/kernel/db/migrations` under its top. */
function coreRepo(name: string) {
  const top = join(scratch, name)
  const dir = join(top, 'shade', 'kernel', 'db', 'migrations')
  mkdirSync(dir, { recursive: true })
  git(top, 'init', '-q')
  writeFileSync(join(dir, '0000_baseline.sql'), '-- Everything.\nCREATE TABLE "a" ("id" text);')
  git(top, 'add', '.')
  git(top, 'commit', '-q', '-m', 'baseline')
  return { top, dir }
}

describe('which migrations are read, and since which tag', () => {
  it('passes everything and says why while there is no release tag (a rename before 0.1.0)', () => {
    const { dir } = coreRepo('untagged')
    writeFileSync(join(dir, '0042_feature_switches_are_module_switches.sql'), '-- Renamed.\nALTER TABLE "feature_switches" RENAME TO "module_switches";')
    const { problems, notes } = addOnlyProblems([{ name: 'core', dir }])
    expect(problems).toEqual([])
    expect(notes).toEqual([expect.stringContaining('no release tag yet')])
    expect(notes[0]).toContain('first migration after the 0.1.0 tag')
  })

  it('reads the newest release tag, whatever else is tagged', () => {
    const { top } = coreRepo('tags')
    for (const tag of ['v0.9.0', 'v0.10.0', 'v0.11.0-rc.1', 'nightly']) git(top, 'tag', tag)
    expect(lastReleaseTag(top)).toEqual({ tag: 'v0.10.0', version: '0.10.0' })
    expect(lastReleaseTag(join(scratch, 'untagged'))).toBeNull()
  })

  it('checks only the migrations added after the tag, committed or not', () => {
    const { top, dir } = coreRepo('tagged')
    writeFileSync(join(dir, '0001_before.sql'), '-- Old.\nALTER TABLE "a" DROP COLUMN "x";')
    git(top, 'add', '.')
    git(top, 'commit', '-q', '-m', 'before the release')
    git(top, 'tag', 'v0.1.0')
    expect(addOnlyProblems([{ name: 'core', dir }]).problems).toEqual([])

    writeFileSync(join(dir, '0002_adds.sql'), '-- Adds.\nALTER TABLE "a" ADD COLUMN "y" text;')
    writeFileSync(join(dir, '0003_drops.sql'), '-- Drops.\nALTER TABLE "a" DROP COLUMN "y";')
    git(top, 'add', '.')
    git(top, 'commit', '-q', '-m', 'after the release')
    writeFileSync(join(dir, '0004_renames.sql'), '-- Renames.\nALTER TABLE "a" RENAME TO "b";')
    writeFileSync(join(dir, '0005_contract.sql'), '-- contract: 0.1.0 stopped using a.z\nALTER TABLE "a" DROP COLUMN "z";')

    expect(addedSince(top, 'v0.1.0', 'shade/kernel/db/migrations')).toEqual([
      'shade/kernel/db/migrations/0002_adds.sql',
      'shade/kernel/db/migrations/0003_drops.sql',
      'shade/kernel/db/migrations/0004_renames.sql',
      'shade/kernel/db/migrations/0005_contract.sql'
    ])
    const { problems, notes } = addOnlyProblems([{ name: 'core', dir }])
    expect(notes).toEqual(['core: 4 migrations added since v0.1.0.'])
    expect(problems.map(problem => problem.split(':')[0])).toEqual(['core/0003_drops.sql', 'core/0004_renames.sql'])
  })

  it('finds core and the plugins of a workspace, and reads a plugin by its own repository\'s tags', () => {
    const workspace = join(scratch, 'workspace')
    const shade = join(workspace, 'shade')
    const migrations = join(shade, 'shade', 'kernel', 'db', 'migrations')
    mkdirSync(migrations, { recursive: true })
    const plugin = join(workspace, 'plugins', 'shop')
    mkdirSync(join(plugin, 'migrations'), { recursive: true })
    mkdirSync(join(workspace, 'plugins', 'no-migrations'))
    expect(migrationFolders(shade)).toEqual([{ name: 'core', dir: migrations }, { name: 'shop', dir: join(plugin, 'migrations') }])

    git(plugin, 'init', '-q')
    writeFileSync(join(plugin, 'migrations', '0000_shop.sql'), '-- Shop.\nCREATE TABLE "shop_a" ("id" text);')
    git(plugin, 'add', '.')
    git(plugin, 'commit', '-q', '-m', 'shop')
    git(plugin, 'tag', 'v1.0.0')
    writeFileSync(join(plugin, 'migrations', '0001_drop.sql'), '-- Drops.\nDROP TABLE "shop_a";')
    const { problems, notes } = addOnlyProblems([{ name: 'shop', dir: join(plugin, 'migrations') }])
    expect(notes).toEqual(['shop: 1 migration added since v1.0.0.'])
    expect(problems).toEqual([expect.stringContaining('shop/0001_drop.sql: drops a table')])
  })
})
