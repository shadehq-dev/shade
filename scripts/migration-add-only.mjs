// `pnpm migrations:add-only`: a release's new migrations may only add (decision 0004 point 6). While the new dash container
// migrates, the old dash, public and worker containers still serve (point 13.5), so a migration since the last
// release tag must not drop or rename a table, a column or an enum type or value, change a column's type, add `NOT NULL`
// to a column old code does not write (no default), drop a default, or add a constraint or a unique index old code's
// writes would break: dropping a constraint or a unique-named index goes too, since old code's ON CONFLICT may rely on
// it (the SQL does not say whether an index is unique, so a name with `uniq` or ending `_key` stands for it). What a new
// table holds is free, and so is a foreign key, check or unique constraint or index that names only columns the same
// migration adds (unless they get a default). A DO block is read for the drops, renames and type changes in its body.
// A released migration that is modified, deleted or renamed since the tag is a problem too: released ones never change.
//
// A contract step that is meant (the release after the code stopped using the thing) says so in a comment of the
// migration, which names that release, and is let through:
//   -- contract: 0.3.0 stopped reading `orders.legacy_note`
// The release must be a tag already (a step cannot contract what the newest release still uses). It covers the whole
// file, so keep such a migration to the one step. A release that cannot wait (an in-place conversion) is marked "needs
// maintenance" in its release file instead (deploy/README.md).
//
// "Since the last release tag" is read from git, per repository: the newest `v<major>.<minor>.<patch>` tag in the
// history, and the migration files added since it (committed, staged or not yet added). Core's migrations are checked
// in this checkout; the modules' only where the workspace holds them next to it (`modules/*/migrations`, each its own
// repository with its own tags): a module's own repository does not run this check yet. A shallow clone with no tag found
// warns that the tags may be missing. With no tag yet nothing is live and the history is squashed before the first release,
// so the check passes and says why: it bites from the first migration after the 0.1.0 tag.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
export const CORE_MIGRATIONS = 'shade/kernel/db/migrations'

const SEMVER_TAG = /^v(\d+)\.(\d+)\.(\d+)$/

/** Compares two `major.minor.patch` versions. */
export function compareVersions(a, b) {
  const [x, y] = [a, b].map(version => version.split('.').map(Number))
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/** The version a migration's `-- contract: <version> …` comment names, or null. */
export function contractRelease(sql) {
  return /^\s*--\s*contract:\s*v?(\d+\.\d+\.\d+)\b/im.exec(sql)?.[1] ?? null
}

/**
 * The statements of a migration, each on one line, with its comments removed and the contents of its string literals
 * blanked (`''`), so neither can hide or fake a statement. Read as SQL reads them: `--` comments (a trailing one too) and
 * block comments, `'...'` strings, `"..."` names (kept whole, spaces and all) and `$tag$ ... $tag$` bodies (kept, for a
 * DO block). Statements end at a `;` outside all of those.
 */
export function statementsOf(sql) {
  const statements = []
  let current = ''
  let i = 0
  while (i < sql.length) {
    const c = sql[i]
    const tag = c === '$' && !/\w/.test(sql[i - 1] ?? '') ? /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i))?.[0] : undefined
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++
    } else if (c === '/' && sql[i + 1] === '*') {
      const close = sql.indexOf('*/', i + 2)
      i = close < 0 ? sql.length : close + 2
      current += ' '
    } else if (c === '\'') {
      i++
      while (i < sql.length && !(sql[i] === '\'' && sql[i + 1] !== '\'')) i += sql[i] === '\'' ? 2 : 1
      i++
      current += '\'\''
    } else if (c === '"') {
      let at = i + 1
      while (at < sql.length && !(sql[at] === '"' && sql[at + 1] !== '"')) at += sql[at] === '"' ? 2 : 1
      current += sql.slice(i, at + 1)
      i = at + 1
    } else if (tag) {
      const close = sql.indexOf(tag, i + tag.length)
      const to = close < 0 ? sql.length : close + tag.length
      current += sql.slice(i, to)
      i = to
    } else if (c === ';') {
      statements.push(current)
      current = ''
      i++
    } else {
      current += c
      i++
    }
  }
  statements.push(current)
  return statements.map(statement => statement.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

const COL = String.raw`("(?:[^"]|"")+"|[A-Za-z_][\w$]*)`
const NAME = String.raw`((?:"(?:[^"]|"")+"|[\w$]+)(?:\.(?:"(?:[^"]|"")+"|[\w$]+))?)`
const unquote = name => name.split('.').map(part => part.startsWith('"') ? part.slice(1, -1).replace(/""/g, '"') : part.toLowerCase()).join('.').replace(/^public\./, '')
const columnOf = name => unquote(name)

/** Splits at the commas outside brackets and quotes. */
function topLevel(text) {
  const parts = []
  let depth = 0
  let quote = ''
  let at = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '\'' || c === '"') {
      quote = c
    } else if (c === '(') {
      depth++
    } else if (c === ')') {
      depth--
    } else if (c === ',' && depth === 0) {
      parts.push(text.slice(at, i))
      at = i + 1
    }
  }
  parts.push(text.slice(at))
  return parts.map(part => part.trim()).filter(Boolean)
}

/** What a DO block's body does that old code would not survive (its statements run, so they are read as they stand). */
const DO_PATTERNS = [
  [/\bDROP\s+(?:TABLE|COLUMN|TYPE)\b/i, 'drops a table, column or type'],
  [/\bDROP\s+CONSTRAINT\s+(?!(?:IF\s+EXISTS\s+)?"?[^\s",;]*_(?:fk|fkey|check)\b)/i, 'drops a constraint'],
  [/\bRENAME\s+(?!CONSTRAINT\b)/i, 'renames something'],
  [/\bSET\s+DATA\s+TYPE\b|\bALTER\s+(?:COLUMN\s+)?\S+\s+TYPE\s+\w/i, 'changes a column\'s type'],
  [/\bSET\s+NOT\s+NULL\b/i, 'adds NOT NULL to an existing column']
]

/** The columns a constraint or index names in its first bracket (`("a", "b")`), or null when it is more than names. */
function listedColumns(text) {
  const group = /^\s*(?:USING\s+\w+\s*)?(?:NULLS\s+NOT\s+DISTINCT\s*)?\(([^()]*)\)/i.exec(text)?.[1]
  if (group === undefined) return null
  const names = group.split(',').map(part => new RegExp(`^\\s*${COL}\\s*$`).exec(part)?.[1])
  return names.every(Boolean) ? names.map(columnOf) : null
}

/** What one clause of an `ALTER TABLE` of an existing table does that old code would not survive, or null. */
function alterProblem(clause, table, added) {
  const text = clause
  const grown = (columns, unique) => columns?.length && columns.every((column) => {
    const known = added.get(`${table}.${column}`)
    return known && !(unique && known.defaulted)
  })
  // A foreign key or a check (named `_fk`, `_fkey` or `_check`) only restricts writes: dropping one loosens them.
  if (/^DROP\s+CONSTRAINT\s+(?:IF\s+EXISTS\s+)?"?[^\s",]*_(?:fk|fkey|check)"?(?:\s+(?:CASCADE|RESTRICT))?\s*$/i.test(text)) return null
  if (/^DROP\s+CONSTRAINT\b/i.test(text)) return 'drops a constraint (old code\'s ON CONFLICT may rely on a unique or primary key one)'
  if (/^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?\S/i.test(text)) return 'drops a column'
  if (/^RENAME\s+(?!CONSTRAINT\b)/i.test(text)) return 'renames a table or a column'
  if (new RegExp(`^ALTER\\s+(?:COLUMN\\s+)?${COL}\\s+(?:SET\\s+DATA\\s+)?TYPE\\b`, 'i').test(text)) return 'changes a column\'s type'
  if (new RegExp(`^ALTER\\s+(?:COLUMN\\s+)?${COL}\\s+SET\\s+NOT\\s+NULL\\b`, 'i').test(text)) return 'adds NOT NULL to an existing column'
  if (new RegExp(`^ALTER\\s+(?:COLUMN\\s+)?${COL}\\s+DROP\\s+DEFAULT\\b`, 'i').test(text)) return 'drops a column\'s default'
  const constraint = new RegExp(`^ADD\\s+(?:CONSTRAINT\\s+${COL}\\s+)?(PRIMARY\\s+KEY|UNIQUE|CHECK|FOREIGN\\s+KEY|EXCLUDE)\\b(.*)$`, 'i').exec(text)
  if (constraint) {
    const kind = constraint[2].toUpperCase().replace(/\s+/g, ' ')
    const rest = constraint[3]
    // A constraint that names only columns this migration adds cannot break an old write: old code never sets them.
    if (kind === 'CHECK') {
      // A reference may be qualified ("table"."column"): the last part is the column.
      const named = [...rest.matchAll(/(?:"(?:[^"]|"")+"\.)?"((?:[^"]|"")+)"/g)].map(match => match[1].replace(/""/g, '"'))
      if (grown(named, false)) return null
    } else if (kind !== 'EXCLUDE' && grown(listedColumns(rest), kind !== 'FOREIGN KEY')) {
      return null
    }
    return 'adds a constraint to an existing table'
  }
  const column = new RegExp(`^ADD\\s+(?:COLUMN\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?${COL}\\s*(.*)$`, 'i').exec(text)
  if (column) {
    const definition = column[2]
    return /\bNOT\s+NULL\b/i.test(definition) && !/\b(?:DEFAULT|GENERATED|(?:small|big)?serial)\b/i.test(definition) ? 'adds a NOT NULL column without a default' : null
  }
  return null
}

/** The columns each `ADD COLUMN` of the migration adds, as `table.column`, with whether they get a non-null default. */
function addedColumns(statements) {
  const added = new Map()
  for (const statement of statements) {
    const alter = new RegExp(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${NAME}\\s+([\\s\\S]*)$`, 'i').exec(statement)
    if (!alter) continue
    for (const clause of topLevel(alter[2])) {
      const column = new RegExp(`^ADD\\s+(?:COLUMN\\s+)?(?:IF\\s+NOT\\s+EXISTS\\s+)?${COL}\\s*(.*)$`, 'i').exec(clause)
      if (!column || /^ADD\s+(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)\b/i.test(clause)) continue
      added.set(`${unquote(alter[1])}.${columnOf(column[1])}`, { defaulted: /\bDEFAULT\s+(?!NULL\b)\S/i.test(column[2]) })
    }
  }
  return added
}

/**
 * What a migration's SQL does that the previous release's code would not survive, one `{ statement, reason }` each.
 * What a table the migration creates itself holds is free, and so is a foreign key, check or unique constraint (or
 * unique index) that names only columns the migration adds to an existing table, unless they get a default value (every
 * existing row would share it). A DO block is read for what its body drops, renames or changes.
 */
export function statementProblems(sql) {
  const statements = statementsOf(sql)
  const created = new Set(statements.flatMap((statement) => {
    const name = new RegExp(`^CREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}`, 'i').exec(statement)?.[1]
    return name ? [unquote(name)] : []
  }))
  const added = addedColumns(statements)
  const problems = []
  const add = (statement, reason) => problems.push({ statement: statement.length > 120 ? `${statement.slice(0, 117)}...` : statement, reason })
  for (const statement of statements) {
    if (/^DROP\s+TABLE\b/i.test(statement)) {
      add(statement, 'drops a table')
    } else if (/^DROP\s+TYPE\b/i.test(statement)) {
      add(statement, 'drops a type')
    } else if (/^ALTER\s+TYPE\s+\S+\s+RENAME\b/i.test(statement)) {
      add(statement, 'renames a type or an enum value')
    } else if (/^DROP\s+INDEX\b/i.test(statement)) {
      // The SQL does not say whether an index is unique: the name does, in this repository's convention.
      if (/uniq|_key\b/i.test(statement.replace(/^DROP\s+INDEX\b/i, ''))) add(statement, 'drops a unique index (old code\'s ON CONFLICT may rely on it)')
    } else if (/^CREATE\s+UNIQUE\s+INDEX\b/i.test(statement)) {
      const on = new RegExp(`\\bON\\s+(?:ONLY\\s+)?${NAME}(.*)$`, 'i').exec(statement)
      const table = on ? unquote(on[1]) : null
      const columns = on ? listedColumns(on[2]) : null
      const grown = columns?.length && columns.every((column) => {
        const known = added.get(`${table}.${column}`)
        return known && !known.defaulted
      })
      if (!table || !(created.has(table) || grown)) add(statement, 'adds a unique index to an existing table')
    } else if (/^DO\b/i.test(statement)) {
      for (const [pattern, reason] of DO_PATTERNS) if (pattern.test(statement)) add(statement, `in a DO block: ${reason}`)
    } else {
      const alter = new RegExp(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${NAME}\\s+([\\s\\S]*)$`, 'i').exec(statement)
      if (!alter || created.has(unquote(alter[1]))) continue
      for (const clause of topLevel(alter[2])) {
        const reason = alterProblem(clause, unquote(alter[1]), added)
        if (reason) add(statement, reason)
      }
    }
  }
  return problems
}

/**
 * What stops one new migration: its statements, unless it names the release that stopped using the thing in a
 * `-- contract: <version>` comment and that version is released (`released`, the newest tag's).
 */
export function migrationProblems(file, sql, released) {
  const found = statementProblems(sql.replace(/^\uFEFF/, ''))
  if (!found.length) return []
  const named = contractRelease(sql)
  if (named && compareVersions(named, released) <= 0) return []
  const how = named
    ? `its contract comment names ${named}, which is not released (the newest tag is v${released})`
    : 'add it in one release and drop or change it in a later one, or mark the step "-- contract: <release that stopped using it>"'
  return found.map(({ statement, reason }) => `${file}: ${reason} (${statement}); ${how}`)
}

function git(repo, args) {
  const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim().split('\n').filter(Boolean) : null
}

/** The newest release tag (`v1.2.3`) in the repository's history, as `{ tag, version }`, or null before the first. */
export function lastReleaseTag(repo, run = git) {
  const tags = (run(repo, ['tag', '--list', 'v*', '--merged', 'HEAD']) ?? []).flatMap(tag => SEMVER_TAG.test(tag) ? [tag.slice(1)] : [])
  const version = tags.sort(compareVersions).pop()
  return version ? { tag: `v${version}`, version } : null
}

/** The `.sql` files under `dir` (a path from the repository's top) added since `tag`: committed, staged or untracked. */
export function addedSince(repo, tag, dir, run = git) {
  const files = [
    ...(run(repo, ['diff', '--name-only', '--no-renames', '--diff-filter=A', tag, '--', dir]) ?? []),
    ...(run(repo, ['ls-files', '--others', '--exclude-standard', '--', dir]) ?? [])
  ]
  return [...new Set(files)].filter(file => file.endsWith('.sql')).sort()
}

/** The `.sql` files under `dir` that existed at `tag` and were modified, deleted or renamed since (a rename is a delete and an add). */
export function changedSince(repo, tag, dir, run = git) {
  return (run(repo, ['diff', '--name-only', '--no-renames', '--diff-filter=MD', tag, '--', dir]) ?? []).filter(file => file.endsWith('.sql')).sort()
}

/**
 * Core's migrations and, beside this checkout in the workspace, each module's: `{ name, dir }` for every folder of
 * migrations there is. A module that is not its own repository is left out (nothing to read its tags from).
 */
export function migrationFolders(checkout = root) {
  const folders = [{ name: 'core', dir: join(checkout, CORE_MIGRATIONS) }]
  const plugins = join(dirname(checkout), 'modules')
  if (existsSync(plugins)) {
    for (const entry of readdirSync(plugins, { withFileTypes: true })) {
      const dir = join(plugins, entry.name, 'migrations')
      if (entry.isDirectory() && existsSync(dir)) folders.push({ name: entry.name, dir })
    }
  }
  return folders.filter(folder => existsSync(folder.dir))
}

/**
 * Checks each folder's migrations added since its repository's last release tag. Returns `{ problems, notes }`: the
 * lines that fail the check, and one line per folder saying what was read or why nothing was.
 */
export function addOnlyProblems(folders = migrationFolders(), run = git) {
  const problems = []
  const notes = []
  for (const { name, dir } of folders) {
    const top = run(dir, ['rev-parse', '--show-toplevel'])?.[0]
    if (!top) {
      notes.push(`${name}: not in a git repository, so no release tag to compare with; nothing checked.`)
      continue
    }
    if (resolve(top) !== resolve(dir, name === 'core' ? '../../../..' : '..')) {
      notes.push(`${name}: its migrations are not at the top of their own repository, so no tags of its own; nothing checked.`)
      continue
    }
    const release = lastReleaseTag(top, run)
    if (!release) {
      const shallow = run(top, ['rev-parse', '--is-shallow-repository'])?.[0] === 'true'
      notes.push(shallow
        ? `warning: ${name}: no release tag found, but this is a shallow clone, so the tags may be missing and nothing was checked; fetch them (git fetch --unshallow --tags) and run it again.`
        : `${name}: no release tag yet (no vX.Y.Z tag in its history), so nothing is live and every migration passes; the check starts with the first migration after the 0.1.0 tag.`)
      continue
    }
    const folder = relative(top, dir).split('\\').join('/')
    const files = addedSince(top, release.tag, folder, run)
    notes.push(`${name}: ${files.length} migration${files.length === 1 ? '' : 's'} added since ${release.tag}.`)
    for (const file of changedSince(top, release.tag, folder, run)) {
      problems.push(`${name}/${file.split('/').pop()}: released in ${release.tag} and changed, renamed or deleted since; a released migration is never changed, write a new one`)
    }
    for (const file of files) {
      const path = join(top, file)
      if (existsSync(path)) problems.push(...migrationProblems(`${name}/${file.split('/').pop()}`, readFileSync(path, 'utf8'), release.version))
    }
  }
  return { problems, notes }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { problems, notes } = addOnlyProblems()
  for (const note of notes) (note.startsWith('warning:') ? console.warn : console.info)(note)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exitCode = 1
  else console.info('Every new migration only adds.')
}
