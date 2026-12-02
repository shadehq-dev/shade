// `pnpm migrations:add-only`: a release's new migrations may only add (decision 0004 point 6). While the new admin
// migrates, the old admin, public and worker containers still serve (point 13.5), so a migration since the last
// release tag must not drop or rename a table, a column or an enum type or value, change a column's type, add `NOT NULL`
// to a column old code does not write (no default), drop a default, or add a constraint or a unique index old code's
// writes would break. What a new table in the same migration holds is free: old code does not know it.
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
// in this checkout; the plugins' next to it when SHADE sits in the workspace (`plugins/*/migrations`, each its own
// repository with its own tags). With no tag yet nothing is live and the history is squashed before the first release,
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

/** The SQL without its comments (`--` to the end of a line, block comments), strings left alone but for their comment marks. */
export function stripComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').split('\n').map(line => line.replace(/^\s*--.*$/, '')).join('\n')
}

const unquote = name => name.replace(/"/g, '').replace(/^public\./i, '').toLowerCase()
const NAME = String.raw`((?:"[^"]+"|[\w$]+)(?:\.(?:"[^"]+"|[\w$]+))?)`

/** Splits at the commas outside brackets and quotes. */
function topLevel(text) {
  const parts = []
  let depth = 0
  let quote = false
  let at = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\'') quote = !quote
    else if (quote) continue
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(at, i))
      at = i + 1
    }
  }
  parts.push(text.slice(at))
  return parts.map(part => part.trim()).filter(Boolean)
}

/** What one clause of an `ALTER TABLE` does that old code would not survive, or null. */
function alterProblem(clause) {
  const text = clause.replace(/\s+/g, ' ').trim()
  if (/^DROP\s+(?:COLUMN\s+)?(?:IF\s+EXISTS\s+)?(?!CONSTRAINT\b)\S/i.test(text)) return 'drops a column'
  if (/^RENAME\s+(?!CONSTRAINT\b)/i.test(text)) return 'renames a table or a column'
  if (/^ALTER\s+(?:COLUMN\s+)?\S+\s+(?:SET\s+DATA\s+)?TYPE\b/i.test(text)) return 'changes a column\'s type'
  if (/^ALTER\s+(?:COLUMN\s+)?\S+\s+SET\s+NOT\s+NULL\b/i.test(text)) return 'adds NOT NULL to an existing column'
  if (/^ALTER\s+(?:COLUMN\s+)?\S+\s+DROP\s+DEFAULT\b/i.test(text)) return 'drops a column\'s default'
  if (/^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?\S/i.test(text) && !/^ADD\s+(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)\b/i.test(text)) {
    return /\bNOT\s+NULL\b/i.test(text) && !/\b(?:DEFAULT|GENERATED)\b/i.test(text) ? 'adds a NOT NULL column without a default' : null
  }
  if (/^ADD\s+(?:CONSTRAINT\s+\S+\s+)?(?:PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|EXCLUDE)\b/i.test(text)) return 'adds a constraint to an existing table'
  return null
}

/**
 * What a migration's SQL does that the previous release's code would not survive, one `{ statement, reason }` each.
 * Tables the migration creates itself are free. Comments are not read.
 */
export function statementProblems(sql) {
  const statements = stripComments(sql).split(/;|-->\s*statement-breakpoint/).map(statement => statement.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const created = new Set(statements.flatMap((statement) => {
    const name = new RegExp(String.raw`^CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${NAME}`, 'i').exec(statement)?.[1]
    return name ? [unquote(name)] : []
  }))
  const problems = []
  const add = (statement, reason) => problems.push({ statement: statement.length > 120 ? `${statement.slice(0, 117)}...` : statement, reason })
  for (const statement of statements) {
    if (/^DROP\s+TABLE\b/i.test(statement)) {
      add(statement, 'drops a table')
    } else if (/^DROP\s+TYPE\b/i.test(statement)) {
      add(statement, 'drops a type')
    } else if (/^ALTER\s+TYPE\s+\S+\s+RENAME\b/i.test(statement)) {
      add(statement, 'renames a type or an enum value')
    } else if (/^CREATE\s+UNIQUE\s+INDEX\b/i.test(statement)) {
      const table = new RegExp(String.raw`\bON\s+(?:ONLY\s+)?${NAME}`, 'i').exec(statement)?.[1]
      if (!table || !created.has(unquote(table))) add(statement, 'adds a unique index to an existing table')
    } else {
      const alter = new RegExp(String.raw`^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${NAME}\s+([\s\S]*)$`, 'i').exec(statement)
      if (!alter || created.has(unquote(alter[1]))) continue
      for (const clause of topLevel(alter[2])) {
        const reason = alterProblem(clause)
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
    ...(run(repo, ['diff', '--name-only', '--diff-filter=A', tag, '--', dir]) ?? []),
    ...(run(repo, ['ls-files', '--others', '--exclude-standard', '--', dir]) ?? [])
  ]
  return [...new Set(files)].filter(file => file.endsWith('.sql')).sort()
}

/**
 * Core's migrations and, beside this checkout in the workspace, each plugin's: `{ name, dir }` for every folder of
 * migrations there is. A plugin that is not its own repository is left out (nothing to read its tags from).
 */
export function migrationFolders(checkout = root) {
  const folders = [{ name: 'core', dir: join(checkout, CORE_MIGRATIONS) }]
  const plugins = join(dirname(checkout), 'plugins')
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
      notes.push(`${name}: no release tag yet (no vX.Y.Z tag in its history), so nothing is live and every migration passes; the check starts with the first migration after the 0.1.0 tag.`)
      continue
    }
    const files = addedSince(top, release.tag, relative(top, dir).split('\\').join('/'), run)
    notes.push(`${name}: ${files.length} migration${files.length === 1 ? '' : 's'} added since ${release.tag}.`)
    for (const file of files) {
      const path = join(top, file)
      if (existsSync(path)) problems.push(...migrationProblems(`${name}/${file.split('/').pop()}`, readFileSync(path, 'utf8'), release.version))
    }
  }
  return { problems, notes }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { problems, notes } = addOnlyProblems()
  for (const note of notes) console.info(note)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exitCode = 1
  else console.info('Every new migration only adds.')
}
