// What core's migrations say about themselves (`pnpm migrations:notes`; shade/kernel/db/migrations/README.md, "Adding
// one"): every migration starts with a comment (its first lines start with `--`) and has a row in the README's table,
// and, from 0.1.0 on, one that renames a table or a column names its test in that row ("Tested in `<test file>`"), a
// file that exists. Until 0.1.0 a rename is a plain generated migration with no test on data (decision 0004 point 6).
// The workspace's `pnpm migrations:check` runs the migrations themselves. test/scripts/migration-notes.test.ts runs this
// over core's migrations as they are.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
export const MIGRATIONS = 'shade/kernel/db/migrations'

/** Whether a rename must name its test: false until 0.1.0 is released; switched on with the squash just before it. */
export const RENAMES_NEED_TESTS = false

/** Whether a migration renames a table or a column (`ALTER TABLE … RENAME [COLUMN] … TO`, not a key's `RENAME CONSTRAINT`). */
export function renames(sql) {
  const code = sql.split('\n').filter(line => !line.trimStart().startsWith('--')).join('\n')
  return /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?\S+\s+RENAME\s+(?!CONSTRAINT\b)/i.test(code)
}

/** The README's rows, by migration tag: a row starts `| \`<tag>\` |`. */
export function readmeRows(readme) {
  return new Map(readme.split('\n').flatMap((line) => {
    const tag = /^\| `(\d{4}_[a-z0-9_]+)` \|/.exec(line)
    return tag ? [[tag[1], line]] : []
  }))
}

/**
 * What is missing, one line per problem: a header, a row, or a rename's test. A test path is read from SHADE's root
 * (`shade/test/…`) or from core's package (`test/…`), as the rows write it.
 */
export function migrationProblems(dir = join(root, MIGRATIONS), checkout = root, { renamesNeedTests = RENAMES_NEED_TESTS } = {}) {
  const rows = readmeRows(readFileSync(join(dir, 'README.md'), 'utf8'))
  const problems = []
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
    const tag = file.slice(0, -'.sql'.length)
    const sql = readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '') // a byte order mark
    if (!sql.startsWith('--')) problems.push(`${file}: no header comment (start it with -- lines: what it does and why)`)
    const row = rows.get(tag)
    if (!row) {
      problems.push(`${tag}: no row in README.md`)
      continue
    }
    if (!renamesNeedTests || !renames(sql)) continue
    const test = /Tested in `([^`]+)`/.exec(row)?.[1]
    if (!test) problems.push(`${tag}: renames a table or a column, but its README row names no test ("Tested in \`…\`")`)
    else if (![checkout, join(checkout, 'shade')].some(base => existsSync(join(base, test)))) problems.push(`${tag}: its README row names a test that is not there: ${test}`)
  }
  return problems
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = migrationProblems()
  for (const problem of problems) console.error(`${MIGRATIONS}/${problem}`)
  if (problems.length) process.exitCode = 1
  else console.info('Every migration has a header comment and a README row.')
}
