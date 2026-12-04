import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  addedSince, addOnlyProblems, changedSince, compareVersions, contractRelease, lastReleaseTag, migrationFolders, migrationProblems, statementProblems, statementsOf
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
      'ALTER TABLE "b" ALTER COLUMN "x" DROP NOT NULL;',
      'ALTER TABLE "b" RENAME CONSTRAINT "b_pkey" TO "c_pkey";',
      'CREATE INDEX "b_x" ON "b" ("x");',
      'DROP INDEX "b_y";',
      'ALTER TABLE "b" ADD COLUMN "n" serial NOT NULL;',
      'ALTER TABLE "b" ADD COLUMN "ref" uuid;',
      'ALTER TABLE "b" ADD CONSTRAINT "b_ref_fk" FOREIGN KEY ("ref") REFERENCES "public"."a"("id") ON DELETE set null ON UPDATE no action;',
      'ALTER TABLE "b" ADD CONSTRAINT "b_pair_check" CHECK (("b"."ref" is null) or ("b"."note2" is not null));',
      'ALTER TABLE "b" ADD COLUMN "note2" text;',
      'CREATE UNIQUE INDEX "b_ref_idx" ON "b" USING btree ("ref") WHERE "b"."ref" is not null;',
      'DO $$ BEGIN IF true THEN CREATE INDEX "b_z" ON "b" ("z"); END IF; END $$;',
      'ALTER TABLE "b" ADD COLUMN "label" text DEFAULT \'DROP TABLE x; NOT NULL\';',
      'ALTER TABLE "my table" ADD COLUMN "my col" text; -- DROP COLUMN "x"',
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
    expect(reasons('ALTER TABLE "b" DROP CONSTRAINT "b_old";')).toEqual(['drops a constraint (old code\'s ON CONFLICT may rely on a unique or primary key one)'])
    expect(reasons('ALTER TABLE "b" DROP CONSTRAINT "b_a_fk";')).toEqual([])
    expect(reasons('ALTER TABLE "b" DROP CONSTRAINT IF EXISTS "b_amount_check";')).toEqual([])
    expect(reasons('ALTER TABLE "b" DROP CONSTRAINT "b_a_key";')).toHaveLength(1)
    expect(reasons('DROP INDEX "a_x_unique";')).toEqual(['drops a unique index (old code\'s ON CONFLICT may rely on it)'])
    expect(reasons('DROP INDEX "a_x_idx";')).toEqual([])
    expect(reasons('DROP TYPE "kind";')).toEqual(['drops a type'])
    expect(reasons('ALTER TYPE "kind" RENAME VALUE \'a\' TO \'b\';')).toEqual(['renames a type or an enum value'])
  })

  it('lets a foreign key, check or unique constraint through when it names only columns the migration adds', () => {
    const pair = 'ALTER TABLE "a" ADD COLUMN "x" uuid;\n--> statement-breakpoint\nALTER TABLE "a" ADD CONSTRAINT "a_x_fk" FOREIGN KEY ("x") REFERENCES "public"."b"("id");'
    expect(reasons(pair)).toEqual([])
    // The other way round, as drizzle may order them: the constraint comes first.
    expect(reasons('ALTER TABLE "a" ADD CONSTRAINT "a_x_fk" FOREIGN KEY ("x") REFERENCES "b"("id");\nALTER TABLE "a" ADD COLUMN "x" uuid;')).toEqual([])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" integer;\nALTER TABLE "a" ADD COLUMN "y" integer;\nALTER TABLE "a" ADD CONSTRAINT "c" CHECK (("a"."x" is null) = ("a"."y" is null));')).toEqual([])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text;\nALTER TABLE "a" ADD CONSTRAINT "c" UNIQUE ("x");')).toEqual([])
    // One column it did not add makes the constraint a risk for old writes.
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" integer;\nALTER TABLE "a" ADD CONSTRAINT "c" CHECK ("a"."x" is null or "a"."old" > 0);')).toEqual(['adds a constraint to an existing table'])
    expect(reasons('ALTER TABLE "a" ADD CONSTRAINT "c" FOREIGN KEY ("old") REFERENCES "b"("id");')).toEqual(['adds a constraint to an existing table'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text;\nALTER TABLE "a" ADD CONSTRAINT "c" UNIQUE ("x", "old");')).toEqual(['adds a constraint to an existing table'])
    // A new column with a default has one value in every existing row, so a unique key on it is refused.
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text DEFAULT \'a\';\nCREATE UNIQUE INDEX "a_x" ON "a" ("x");')).toEqual(['adds a unique index to an existing table'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text DEFAULT \'a\';\nALTER TABLE "a" ADD CONSTRAINT "c" UNIQUE ("x");')).toEqual(['adds a constraint to an existing table'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text;\nCREATE UNIQUE INDEX "a_x" ON "a" ("x");')).toEqual([])
  })

  it('reads strings, trailing comments, quoted names and DO blocks as SQL does', () => {
    // A comment or a string cannot hide a missing default, nor fake a statement.
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text NOT NULL -- DEFAULT \'\'\n;')).toEqual(['adds a NOT NULL column without a default'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text NOT NULL /* DEFAULT \'\' */;')).toEqual(['adds a NOT NULL column without a default'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text DEFAULT \'x; DROP TABLE "b"\' NOT NULL;')).toEqual([])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "x" text DEFAULT \'it\'\'s;\';\nDROP TABLE "b";')).toEqual(['drops a table'])
    expect(statementsOf('SELECT 1; -- a;b\nSELECT \'a;b\'; /* c; */ SELECT "d;e"')).toEqual(['SELECT 1', 'SELECT \'\'', 'SELECT "d;e"'])
    // Quoted names with spaces, and serial columns, which have a default.
    expect(reasons('ALTER TABLE "my table" DROP COLUMN "my col";')).toEqual(['drops a column'])
    expect(reasons('ALTER TABLE "my table" ALTER COLUMN "my col" SET DATA TYPE integer;')).toEqual(['changes a column\'s type'])
    expect(reasons('ALTER TABLE "my table" ALTER COLUMN "my col" SET NOT NULL;')).toEqual(['adds NOT NULL to an existing column'])
    expect(reasons('ALTER TABLE "a" ADD COLUMN "n" bigserial NOT NULL;')).toEqual([])
    expect(reasons('ALTER TABLE "my table" ADD COLUMN "my col" text NOT NULL;')).toEqual(['adds a NOT NULL column without a default'])
    // A DO block runs its body.
    expect(reasons('DO $$ BEGIN ALTER TABLE "a" DROP COLUMN "x"; END $$;')).toEqual(['in a DO block: drops a table, column or type'])
    expect(reasons('DO $body$ BEGIN EXECUTE \'x\'; ALTER TABLE "a" RENAME COLUMN "x" TO "y"; END $body$;')).toEqual(['in a DO block: renames something'])
    expect(reasons('DO $$ BEGIN IF NOT EXISTS (SELECT 1) THEN CREATE INDEX "i" ON "a" ("x"); END IF; END $$;')).toEqual([])
    expect(reasons('CREATE FUNCTION f() RETURNS void AS $$ BEGIN DROP TABLE "a"; END $$ LANGUAGE plpgsql;')).toEqual([])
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
    const plugin = join(workspace, 'modules', 'shop')
    mkdirSync(join(plugin, 'migrations'), { recursive: true })
    mkdirSync(join(workspace, 'modules', 'no-migrations'))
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

/*
 * Core's own history, and the official modules' where the workspace holds them, read as if each migration were new (the tag
 * logic left out). What it flags must be a drop, a rename or one of the reviewed risks below: a foreign key or a check on
 * columns the same migration adds, which every "add a relation" migration has, must never show here.
 */
describe('the migrations that exist', () => {
  const folders = migrationFolders()
  const flagged = (folder: { name: string, dir: string }) => readdirSync(folder.dir).filter(file => file.endsWith('.sql')).sort().flatMap(file =>
    statementProblems(readFileSync(join(folder.dir, file), 'utf8')).map(problem => ({ file, ...problem })))
  // Constraints, unique indexes and NOT NULL columns that really are risks to old writes: the checks on existing columns
  // and the unique indexes on a published version column of a table that already had rows.
  const REVIEWED = new Set([
    '0001_contacts.sql', '0002_calendar_holds_waitlist.sql',
    '0001_vat_category.sql', '0006_orders_contact.sql',
    '0011_holds.sql', '0015_promotions.sql'
  ])

  it('flag no relation or check on columns a migration adds itself', () => {
    const risky = folders.flatMap(flagged).filter(problem => /constraint|unique index|NOT NULL/.test(problem.reason) && !/drops a constraint/.test(problem.reason))
    expect(risky.filter(problem => !REVIEWED.has(problem.file) && !/published_read_indexes\.sql$/.test(problem.file)).map(problem => `${problem.file}: ${problem.reason}: ${problem.statement}`)).toEqual([])
  })

  it.skipIf(!existsSync(join(migrationFolders()[0]!.dir, '../../../../../modules')))('let the relation migrations of the plugins through', () => {
    const names = new Set(folders.flatMap(flagged).map(problem => problem.file))
    for (const file of ['0012_organisations.sql', '0002_tracking.sql', '0004_services.sql']) {
      expect(names.has(file), file).toBe(false)
    }
    expect([...names].filter(file => file.endsWith('_theme_entry.sql'))).toEqual([])
  })
})

describe('this checkout', () => {
  it('has no new migration that breaks the previous release (a checkout with no tag passes)', () => {
    expect(addOnlyProblems().problems).toEqual([])
  })
})

describe('released migrations and shallow clones', () => {
  it('flags a released migration that was edited, deleted or renamed since the tag', () => {
    const { top, dir } = coreRepo('released-changes')
    writeFileSync(join(dir, '0001_second.sql'), '-- Second.\nALTER TABLE "a" ADD COLUMN "y" text;')
    writeFileSync(join(dir, '0002_third.sql'), '-- Third.\nALTER TABLE "a" ADD COLUMN "z" text;')
    git(top, 'add', '.')
    git(top, 'commit', '-q', '-m', 'second and third')
    git(top, 'tag', 'v0.1.0')
    writeFileSync(join(dir, '0000_baseline.sql'), '-- Everything, edited.\nCREATE TABLE "a" ("id" text, "k" text);')
    git(top, 'rm', '-q', join('shade', 'kernel', 'db', 'migrations', '0001_second.sql'))
    git(top, 'mv', join('shade', 'kernel', 'db', 'migrations', '0002_third.sql'), join('shade', 'kernel', 'db', 'migrations', '0003_renamed.sql'))
    expect(changedSince(top, 'v0.1.0', 'shade/kernel/db/migrations')).toEqual([
      'shade/kernel/db/migrations/0000_baseline.sql', 'shade/kernel/db/migrations/0001_second.sql', 'shade/kernel/db/migrations/0002_third.sql'
    ])
    // With renames switched off the renamed file is a delete and an add, not a similarity guess.
    expect(addedSince(top, 'v0.1.0', 'shade/kernel/db/migrations')).toEqual(['shade/kernel/db/migrations/0003_renamed.sql'])
    const { problems } = addOnlyProblems([{ name: 'core', dir }])
    expect(problems.filter(problem => problem.includes('released in v0.1.0'))).toHaveLength(3)
  })

  it('warns, instead of saying nothing is live, when a shallow clone has no tag', () => {
    const { top, dir } = coreRepo('shallow')
    const { notes } = addOnlyProblems([{ name: 'core', dir }], (repo, args) => args[0] === 'rev-parse' && args[1] === '--is-shallow-repository' ? ['true'] : args[0] === 'tag' ? [] : gitLines(repo, args))
    expect(notes).toEqual([expect.stringMatching(/^warning: core: no release tag found, but this is a shallow clone/)])
    expect(top).toBeTruthy()
  })
})

function gitLines(repo: string, args: string[]): string[] | null {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim().split('\n').filter(Boolean) : null
}
