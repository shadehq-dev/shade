import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { migrationProblems, readmeRows, renames } from '../../scripts/migration-notes.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'shade-migration-notes-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/* Core's migrations say what they do, and from 0.1.0 a rename names its test (kernel/db/migrations/README.md, "Adding one"). */
describe('the migrations\' notes (pnpm migrations:notes)', () => {
  it('finds nothing missing in core\'s migrations', () => {
    expect(migrationProblems()).toEqual([])
  })

  it('finds a migration without a header, without a row, and, once renames need tests, a rename without its test', () => {
    const checkout = join(scratch, 'shade')
    const dir = join(checkout, 'migrations')
    mkdirSync(join(checkout, 'shade', 'test'), { recursive: true })
    mkdirSync(dir)
    writeFileSync(join(checkout, 'shade', 'test', 'rename.test.ts'), '')
    const files: Record<string, string> = {
      '0000_start.sql': '-- Every table.\nCREATE TABLE "a" ("id" text);',
      '0001_bare.sql': 'CREATE TABLE "b" ("id" text);',
      '0002_unlisted.sql': '-- Not in the README.\nCREATE TABLE "c" ("id" text);',
      '0003_tested_rename.sql': '-- A rename.\nALTER TABLE "a" RENAME TO "d";',
      '0004_untested_rename.sql': '-- A rename.\nALTER TABLE "d" RENAME COLUMN "id" TO "key";',
      '0005_lost_test.sql': '-- A rename.\nALTER TABLE "d" RENAME "key" TO "name";',
      '0006_keys_only.sql': '-- Keys only.\nALTER TABLE "d" RENAME CONSTRAINT "a_pkey" TO "d_pkey";'
    }
    for (const [file, sql] of Object.entries(files)) writeFileSync(join(dir, file), sql)
    writeFileSync(join(dir, 'README.md'), [
      '| Migration | What it changes | Why |',
      '| --- | --- | --- |',
      ...['0000_start', '0001_bare', '0004_untested_rename', '0006_keys_only'].map(tag => `| \`${tag}\` | Something | A reason |`),
      '| `0003_tested_rename` | Renames `a`. Tested in `test/rename.test.ts` | A reason |',
      '| `0005_lost_test` | Renames `key`. Tested in `shade/test/gone.test.ts` | A reason |'
    ].join('\n'))
    // Until 0.1.0 a rename needs no test (decision 0004 point 6): only the header and the row count.
    expect(migrationProblems(dir, checkout)).toEqual([
      '0001_bare.sql: no header comment (start it with -- lines: what it does and why)',
      '0002_unlisted: no row in README.md'
    ])
    expect(migrationProblems(dir, checkout, { renamesNeedTests: true })).toEqual([
      '0001_bare.sql: no header comment (start it with -- lines: what it does and why)',
      '0002_unlisted: no row in README.md',
      '0004_untested_rename: renames a table or a column, but its README row names no test ("Tested in `…`")',
      '0005_lost_test: its README row names a test that is not there: shade/test/gone.test.ts'
    ])
  })

  it('takes a rename of a table or a column as a rename, and not one of a key or in a comment', () => {
    expect(renames('ALTER TABLE "a" RENAME TO "b";')).toBe(true)
    expect(renames('alter table if exists only "a"\n  rename column "x" to "y";')).toBe(true)
    expect(renames('ALTER TABLE "a" RENAME CONSTRAINT "a_pkey" TO "b_pkey";')).toBe(false)
    expect(renames('-- ALTER TABLE "a" RENAME TO "b" was the plan.\nALTER TYPE "t" RENAME TO "u";')).toBe(false)
  })

  it('reads a row by its migration\'s tag', () => {
    expect([...readmeRows('| Migration |\n| `0007_x` | What | Why |\nText `0008_y`').keys()]).toEqual(['0007_x'])
  })
})
