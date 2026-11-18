// The decision records and the files that cite them (docs/decisions/index.md, "How records change"): every decision a
// file cites has a record in docs/decisions, every record has a row in the index, and every link between records
// leads to one. `node scripts/decisions.mjs [--submodules] [folder…]` checks other checkouts too (the docs, the site,
// the plugins).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { missingPoints, pointsOf } from './decision-points.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
export const DECISIONS = 'docs/decisions'

/** The records: number → file name (`0007-trusted-and-untrusted-plugins.md`). */
export function records(dir = join(root, DECISIONS)) {
  return new Map(readdirSync(dir).filter(file => /^\d{4}-[a-z0-9-]+\.md$/.test(file)).map(file => [file.slice(0, 4), file]))
}

/** Records without a row in the index's table: a row starts `| [NNNN](NNNN-….md) |`. */
export function missingFromIndex(dir = join(root, DECISIONS)) {
  const index = readFileSync(join(dir, 'index.md'), 'utf8')
  return [...records(dir)].filter(([number, file]) => !index.includes(`| [${number}](${file}) |`)).map(([, file]) => file)
}

// A four-digit number from 0001 standing alone: not part of a word, a path, a version, an id, an escape or a colour.
// Ranges (`0005–0008`, `0005-0008`) count each end: after a hyphen, a number counts only as a range's far end.
const NUMBER = /(?<![\w.#:/\\])(?:(?<!-)|(?<=(?<![\w.\-#:/\\])00\d\d-))(00\d\d)(?![\w]|-(?!00\d\d))/g
// A path to a record, from anywhere: `docs/decisions/0007-….md`, `../decisions/0007-….md`, a GitHub link.
const PATH = /decisions\/(\d{4}-[a-z0-9-]+\.md)/g
// A link between records, inside docs/decisions: `[0007](0007-….md)`.
const LINK = /\]\((\d{4}-[a-z0-9-]+\.md)(?:#[^)]*)?\)/g

/**
 * Numbers that are not decisions: migrations (`migration 0005`, `0000-0008`, `0008's timestamp`), `0000`. Files where
 * four-digit numbers are migrations' are not read at all (`isChecked`).
 */
function notADecision(text, index, number) {
  const before = text.slice(Math.max(0, index - 12), index)
  const after = text.slice(index + 4, index + 20)
  return number === '0000' || /migrations?[ \t]+`?$/i.test(before) || /\bran[ \t]+$/.test(before)
    || /^'s timestamp/.test(after) || /0000[ \t]*[–-][ \t]*$/.test(before)
}

/**
 * Files read: tracked or new text files, not lockfiles, migrations (their numbers are migrations') or binaries, and not
 * the workspace's dated plans and reviews (`plans/`): they cite the earlier records, which the index's table maps.
 */
export function isChecked(file) {
  return !/(^|\/)pnpm-lock\.yaml$/.test(file)
    && !/^plans\//.test(file)
    && !/(^|\/)migrations\//.test(file)
    && !/\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|pdf|zip|tgz|gz|mp4|webm|svg)$/i.test(file)
}

/**
 * What a file cites that has no record: `file:line: NNNN`. In docs/decisions, links between records are checked
 * (a record names the earlier, replaced records' numbers in plain text, and the index maps them).
 */
export function unknownCitations(file, text, known) {
  const names = new Set(known.values())
  const found = []
  const line = index => text.slice(0, index).split('\n').length
  if (file.startsWith(`${DECISIONS}/`)) {
    for (const match of text.matchAll(LINK)) if (!names.has(match[1])) found.push(`${file}:${line(match.index)}: ${match[1]}`)
    return found
  }
  for (const match of text.matchAll(PATH)) if (!names.has(match[1])) found.push(`${file}:${line(match.index)}: ${match[1]}`)
  const withoutPaths = text.replace(PATH, m => ' '.repeat(m.length))
  for (const match of withoutPaths.matchAll(NUMBER)) {
    if (known.has(match[1]) || notADecision(withoutPaths, match.index, match[1])) continue
    found.push(`${file}:${line(match.index)}: ${match[1]}`)
  }
  return found
}

/** A checkout's checked files with their text (its git files: tracked, and new ones not ignored). */
function* checkedFiles(checkout) {
  const files = execFileSync('git', ['-C', checkout, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n').filter(Boolean)
  const inSubmodule = new Set(submodulesOf(checkout))
  for (const file of files) {
    if (inSubmodule.has(file) || !isChecked(file)) continue
    let text
    try {
      text = readFileSync(join(checkout, file), 'utf8')
    } catch {
      continue // deleted in the working tree
    }
    if (!text.includes('\u0000')) yield [file, text]
  }
}

/** Every unknown citation in a checkout. */
export function unknownCitationsIn(checkout = root, known = records()) {
  const found = []
  for (const [file, text] of checkedFiles(checkout)) found.push(...unknownCitations(file, text, known))
  return found
}

/** Each record's points (`decision-points.mjs`): number → labels. */
export function recordPoints(dir = join(root, DECISIONS)) {
  return new Map([...records(dir)].map(([number, file]) => [number, pointsOf(readFileSync(join(dir, file), 'utf8'))]))
}

/** Every point a checkout cites that its record no longer has. */
export function missingPointsIn(checkout = root, points = recordPoints()) {
  const found = []
  for (const [file, text] of checkedFiles(checkout)) found.push(...missingPoints(file, text, points))
  return found
}

/** A checkout's submodules, as paths inside it (the SHADE workspace's `shade`, `docs`, `site`, `plugins/…`). */
export function submodulesOf(checkout = root) {
  return execFileSync('git', ['-C', checkout, 'ls-files', '-s'], { encoding: 'utf8' })
    .split('\n').filter(entry => entry.startsWith('160000')).map(entry => entry.split('\t')[1])
}

// `node scripts/decisions.mjs [--submodules] [folder…]`: with --submodules, each folder's submodules are checked too
// (the workspace's `pnpm test` runs it so over every repository in it).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2)
  const folders = args.filter(arg => arg !== '--submodules')
  const checkouts = (folders.length ? folders : [root]).flatMap(folder => args.includes('--submodules')
    ? [folder, ...submodulesOf(folder).map(path => join(folder, path))]
    : [folder])
  const problems = [
    ...missingFromIndex().map(file => `${DECISIONS}/${file}: no row in ${DECISIONS}/index.md`),
    ...checkouts.flatMap(checkout => unknownCitationsIn(checkout).map(entry => `${checkout}: ${entry}`)),
    ...checkouts.flatMap(checkout => missingPointsIn(checkout).map(entry => `${checkout}: ${entry}: no such point`))
  ]
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exitCode = 1
  else console.log('Every decision cited has a record, every point cited is in its record, and every record a row in the index.')
}
