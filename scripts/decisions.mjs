// The decision records and the files that cite them (docs/decisions/index.md, "How records change"): every decision a
// file cites has a record in docs/decisions, every record has a row in the index, and every link between records
// leads to one. `node scripts/decisions.mjs [--submodules] [folder…]` checks other checkouts too (the docs, the site,
// the modules); a folder that is not there is skipped. A module's own records (`docs/decisions` in its repository) are
// cited as `website:0001 point 5` and checked the same way.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LABEL, missingPoints, pointsOf } from './decision-points.mjs'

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
// A path into a module's repository, which the module pass checks: `shade-plugin-website/blob/main/docs/`.
const IN_PLUGIN = /shade-plugin-[a-z0-9-]+\/blob\/[^/\s]+\/docs\/$/
// A module's record: `website:0001`, `[website:0001](…)`, then maybe its points.
const PLUGIN_CITATION = new RegExp(String.raw`(?<![\w.#:/\\-])([a-z][a-z0-9-]*):(\d{4})(?![\w])(?:\]\([^)\s]*\))?`
  + String.raw`(?:(?:'s)?,? points? (${LABEL}(?:(?:, | and | to | or |, and )${LABEL})*))?`, 'g')

/**
 * The official modules beside a checkout (`plugins/<name>` in the SHADE workspace): name → its records (number →
 * `{ file, points }`), empty when it has none.
 */
export function moduleRecords(folders) {
  const plugins = new Map()
  for (const folder of folders) {
    const dir = join(folder, 'plugins')
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const decisions = join(dir, entry.name, DECISIONS)
      const own = existsSync(decisions) ? records(decisions) : new Map()
      plugins.set(entry.name, new Map([...own].map(([number, file]) => [number, { file, points: pointsOf(readFileSync(join(decisions, file), 'utf8')) }])))
    }
  }
  return plugins
}

/** What a file cites of a module's records that is not there: `file:line: website:0001` or `… point 5`. */
export function unknownModuleCitations(file, text, plugins) {
  const found = []
  for (const match of text.matchAll(PLUGIN_CITATION)) {
    const [, plugin, number, points] = match
    if (!plugins.has(plugin)) continue
    const where = `${file}:${text.slice(0, match.index).split('\n').length}: ${plugin}:${number}`
    const record = plugins.get(plugin).get(number)
    if (!record) {
      found.push(where)
      continue
    }
    for (const point of points?.split(/, and |, | and | to | or /) ?? []) if (!record.points.has(point)) found.push(`${where} point ${point}`)
  }
  return found
}

/**
 * Numbers that are not decisions: migrations (`migration 0005`, `0000-0008`, `0008's timestamp`), `0000`. Files where
 * four-digit numbers are migrations' are not read at all (`isChecked`).
 */
export function notADecision(text, index, number) {
  const before = text.slice(Math.max(0, index - 12), index)
  const after = text.slice(index + 4, index + 20)
  return number === '0000' || /migrations?[ \t]+`?$/i.test(before) || /\bran[ \t]+$/.test(before)
    || /^'s timestamp/.test(after) || /0000[ \t]*[–-][ \t]*$/.test(before)
}

/**
 * Files read: tracked or new text files, not lockfiles, migrations (their numbers are migrations') or binaries, and not
 * the workspace's dated plans and reviews (`plans/`): they cite the earlier records, which the index's table maps. The
 * renumbering's map holds the earlier numbers too (`decisions-renumber.mjs`).
 */
export function isChecked(file) {
  return !/(^|\/)pnpm-lock\.yaml$/.test(file)
    && !/^plans\//.test(file)
    && !/(^|\/)scripts\/decisions-map\.json$/.test(file)
    && !/(^|\/)migrations\//.test(file)
    && !/\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|pdf|zip|tgz|gz|mp4|webm|svg)$/i.test(file)
}

/**
 * What a file cites that has no record: `file:line: NNNN`. In docs/decisions, links between records are checked
 * (a record names the earlier, replaced records' numbers in plain text, and the index maps them). In a module's
 * checkout, `own` holds its own records: its docs/decisions links between them, and a path may lead to one.
 */
export function unknownCitations(file, text, known, own = new Map()) {
  const names = new Set(known.values())
  const ownNames = new Set(own.values())
  const found = []
  const line = index => text.slice(0, index).split('\n').length
  if (file.startsWith(`${DECISIONS}/`)) {
    const linked = own.size ? ownNames : names
    for (const match of text.matchAll(LINK)) if (!linked.has(match[1])) found.push(`${file}:${line(match.index)}: ${match[1]}`)
    return found
  }
  for (const match of text.matchAll(PATH)) {
    if (names.has(match[1]) || ownNames.has(match[1]) || IN_PLUGIN.test(text.slice(Math.max(0, match.index - 100), match.index))) continue
    found.push(`${file}:${line(match.index)}: ${match[1]}`)
  }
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

/** A checkout's own records, when it is not SHADE's: a module's `docs/decisions`. */
export function ownRecords(checkout) {
  const dir = join(checkout, DECISIONS)
  return resolve(checkout) !== resolve(root) && existsSync(dir) ? records(dir) : new Map()
}

/** Every unknown citation in a checkout, SHADE's records and the modules' (`plugins`, from `moduleRecords`). */
export function unknownCitationsIn(checkout = root, known = records(), plugins = new Map()) {
  const found = []
  const own = ownRecords(checkout)
  for (const [file, text] of checkedFiles(checkout)) {
    found.push(...unknownCitations(file, text, known, own), ...unknownModuleCitations(file, text, plugins))
  }
  return found
}

/** Each record's points (`decision-points.mjs`): number → labels. */
export function recordPoints(dir = join(root, DECISIONS)) {
  return new Map([...records(dir)].map(([number, file]) => [number, pointsOf(readFileSync(join(dir, file), 'utf8'))]))
}

/** Records' history appendices: they cite records and points by the numbers of their day. */
export const HISTORY = `${DECISIONS}/history/`

/** Every point a checkout cites that its record no longer has (not in the history appendices). */
export function missingPointsIn(checkout = root, points = recordPoints()) {
  const found = []
  for (const [file, text] of checkedFiles(checkout)) if (!file.startsWith(HISTORY)) found.push(...missingPoints(file, text, points))
  return found
}

/** A checkout's submodules, as paths inside it (the SHADE workspace's `shade`, `docs`, `site`, `modules/…`). */
export function submodulesOf(checkout = root) {
  return execFileSync('git', ['-C', checkout, 'ls-files', '-s'], { encoding: 'utf8' })
    .split('\n').filter(entry => entry.startsWith('160000')).map(entry => entry.split('\t')[1])
}

// `node scripts/decisions.mjs [--submodules] [folder…]`: with --submodules, each folder's submodules are checked too
// (the workspace's `pnpm test` runs it so over every repository in it, and over the repositories beside it).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2)
  const folders = args.filter(arg => arg !== '--submodules')
  for (const folder of folders) if (!existsSync(folder)) console.log(`${folder}: not here, skipped`)
  const checkouts = (folders.length ? folders : [root]).filter(folder => existsSync(folder)).flatMap(folder => args.includes('--submodules')
    ? [folder, ...submodulesOf(folder).map(path => join(folder, path))]
    : [folder])
  const plugins = moduleRecords(folders.filter(folder => existsSync(folder)))
  const moduleIndexes = checkouts.filter(checkout => ownRecords(checkout).size && existsSync(join(checkout, DECISIONS, 'index.md')))
  const problems = [
    ...missingFromIndex().map(file => `${DECISIONS}/${file}: no row in ${DECISIONS}/index.md`),
    ...moduleIndexes.flatMap(checkout => missingFromIndex(join(checkout, DECISIONS)).map(file => `${checkout}: ${DECISIONS}/${file}: no row in ${DECISIONS}/index.md`)),
    ...checkouts.flatMap(checkout => unknownCitationsIn(checkout, records(), plugins).map(entry => `${checkout}: ${entry}`)),
    ...checkouts.flatMap(checkout => missingPointsIn(checkout).map(entry => `${checkout}: ${entry}: no such point`))
  ]
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exitCode = 1
  else console.log('Every decision cited has a record, every point cited is in its record, and every record a row in the index.')
}
