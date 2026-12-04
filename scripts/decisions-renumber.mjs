// The one-off renumbering of the decision records (docs/decisions/index.md, "How records change"): every citation of a
// record before the renumbering is rewritten to its new record and point, from `decisions-map.json`. Old and new numbers
// overlap, so a text must be rewritten once only: run it once per checkout, and on a branch made before the
// renumbering only over the lines that branch added (`--since <its merge base>`, after rebasing).
//
// `node scripts/decisions-renumber.mjs [--dry-run] [--since <ref>] [--review <file>] <checkout…>`
//
// What it cannot decide is left as it was and listed for a person: a list of points that land in different records, a
// range of records, a record split across several new ones cited without a point (rewritten to its main record, and
// listed to confirm), and numbers of records folded before (the records folded before).
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { citedPoints, LABEL } from './decision-points.mjs'
import { isChecked, notADecision } from './decisions.mjs'

/** The map: `records` (new number or `plugin:NNNN` → file, title, repository) and `old` (old number → record, split, points). */
export function readMap(file = fileURLToPath(new URL('decisions-map.json', import.meta.url))) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

const SEPARATOR = /(, and |, | and | to | or )/
// A path into a module's repository: its own records, numbered on their own.
const IN_PLUGIN = /shade-plugin-[a-z0-9-]+\/blob\/[^/\s]+\/docs\/$/
// A record, in one pass so nothing is rewritten twice: a path (`decisions/0007-….md`, in a link or a URL too), or a
// link (`[0007](0007-….md#x)`) or a number standing alone, then maybe its points.
const REFERENCE = new RegExp(String.raw`decisions\/(?<path>00\d\d)-[a-z0-9-]+\.md`
  + String.raw`|(?<![\w.#:/\\])(?:(?<!-)|(?<=(?<![\w.\-#:/\\])00\d\d-))`
  + String.raw`(?:\[(?<link>00\d\d)\]\((?<prefix>[^)\s]*?)(?<file>00\d\d)-[a-z0-9-]+\.md(?<anchor>#[^)\s]*)?\)|(?<bare>00\d\d)(?![\w]|-(?!00\d\d)))`
  + String.raw`(?<cited>(?:'s)?,? (?:points?) ${LABEL}(?:(?:, | and | to | or |, and )${LABEL})*)?`, 'g')

/** The new record of an old point label (`27.3` of 0010 → `{ record: '0014', label: '12.3' }`), or undefined. */
function mapLabel(map, old, label) {
  const [top, ...rest] = label.split('.')
  const target = map.old[old]?.points[top]
  if (!target) return undefined
  const [record, point] = target.split(' ')
  return { record, label: [point, ...rest].join('.') }
}

/** Where a new record lives, as a link from `file` (a path inside the records' folder, or the module's repository). */
function href(map, record, from) {
  const target = map.records[record]
  if (target.repository) return `https://github.com/shadehq-dev/${target.repository}/blob/main/docs/decisions/${target.file}`
  return `${from}${target.file}`
}

/**
 * One line rewritten: `{ text, changed, review }`. `review` lists what a person must look at, as `kind: text`.
 * `mains` sends a split record cited without a point somewhere other than its main record: `{ old: { record, why } }`,
 * listed with `why` unless `why` is empty.
 */
export function renumberLine(line, map, mains = {}) {
  const review = []
  let changed = 0
  const text = line.replace(REFERENCE, (...args) => {
    const [match] = args
    const offset = args.at(-3)
    const whole = args.at(-2)
    const { path, link: linkNumber, prefix: linkPrefix, file: linkFile, anchor, bare, cited } = args.at(-1)
    if (path) {
      const entry = map.old[path]
      if (!entry || IN_PLUGIN.test(whole.slice(Math.max(0, offset - 100), offset))) return match
      const target = map.records[entry.record]
      if (target.repository) {
        review.push(`path to a plugin's record, left: ${match}`)
        return match
      }
      if (entry.split) review.push(`path to a split record, sent to ${entry.record}: ${match}`)
      changed++
      return `decisions/${target.file}`
    }
    const old = linkNumber ?? bare
    if (linkNumber && linkNumber !== linkFile) return match
    if (/\b(?:old|was|old records?)[ \t]+$/.test(whole.slice(Math.max(0, offset - 12), offset))) return match
    if (bare && notADecision(whole, offset, old)) return match
    if (bare && (/^[–-]00\d\d/.test(whole.slice(offset + 4)) || /00\d\d[–-]$/.test(whole.slice(0, offset)))) {
      review.push(`a range of records, left: ${match.trim()}`)
      return match
    }
    const entry = map.old[old]
    if (!entry) {
      if (Number(old) > 0) review.push(`folded or unknown record: ${match.trim()}`)
      return match
    }
    let record = mains[old]?.record ?? entry.record
    let points = ''
    if (cited) {
      const [, lead, list] = /^((?:'s)?,? points? )(.*)$/.exec(cited)
      const parts = list.split(SEPARATOR)
      const mapped = parts.map((part, i) => i % 2 ? part : mapLabel(map, old, part))
      const labels = mapped.filter((_, i) => i % 2 === 0)
      if (labels.some(label => !label)) {
        review.push(`point not in the map: ${match.trim()}`)
        return match
      }
      const targets = new Set(labels.map(label => label.record))
      if (targets.size > 1) {
        review.push(`points in different records: ${match.trim()}`)
        return match
      }
      record = labels[0].record
      const to = parts.indexOf(' to ')
      if (to > 0) {
        const span = (a, b) => Number(b.split('.')[0]) - Number(a.split('.')[0])
        if (span(parts[to - 1], parts[to + 1]) !== span(mapped[to - 1].label, mapped[to + 1].label)) {
          review.push(`a range that is not one range any more: ${match.trim()}`)
          return match
        }
      }
      points = lead + mapped.map((part, i) => i % 2 ? part : part.label).join('')
    } else if (entry.split && mains[old]?.why !== '') {
      review.push(`record split, sent to ${record}${mains[old] ? ` ${mains[old].why}` : ''}: ${match.trim()}`)
    }
    changed++
    const label = linkNumber ? `[${record}](${href(map, record, linkPrefix)}${map.records[record].repository ? '' : anchor ?? ''})` : record
    return label + points
  })
  return { text, changed, review }
}

/**
 * Where a file's split records cited without a point go: to the one record its own point citations of that record lead
 * to, or else, in a module's repository (`plugin`), to that module's record when the old record has one.
 */
export function mainsOf(text, map, plugin) {
  const mains = {}
  const targets = {}
  for (const { record, point } of citedPoints(text)) {
    const target = mapLabel(map, record, point)
    if (target && map.old[record].split) (targets[record] ??= new Set()).add(target.record)
  }
  for (const [old, entry] of Object.entries(map.old)) {
    if (!entry.split) continue
    if (targets[old]?.size === 1) mains[old] = { record: [...targets[old]][0], why: 'by the file\'s own points' }
    else if (plugin) {
      const own = Object.values(entry.points).map(point => point.split(' ')[0]).find(record => record.startsWith(`${plugin}:`))
      if (own) mains[old] = { record: own, why: '' }
    }
  }
  return mains
}

// A citation wrapped over two lines: a record at the end of one (`[0006](0006-….md)`, `decision 0006`), its points at
// the start of the next, after any comment marker (`// point 14`, ` * points 3 and 4`).
const ENDS_IN_RECORD = /(?:\[00\d\d\]\([^)\s]*\)|(?<![\w.#:/\\-])00\d\d)(?:'s)?,?[ \t]*$/
const STARTS_WITH_POINTS = new RegExp(String.raw`^([ \t]*(?:\/\/+|\*|#+|--)?[ \t]*)(points? ${LABEL}(?:(?:, | and | to | or |, and )${LABEL})*)`)
const TRAILING_POINTS = new RegExp(String.raw` (points? ${LABEL}(?:(?:, | and | to | or |, and )${LABEL})*)$`)

/** A text rewritten, only on the lines `only` holds (1-based) when given; `plugin` names the module whose repository it is. */
export function renumberText(file, text, map, only, plugin) {
  const review = []
  let changed = 0
  const mains = mainsOf(text, map, plugin)
  const lines = text.split('\n')
  const asked = index => !only || only.has(index + 1)
  const note = (index, result) => {
    changed += result.changed
    for (const item of result.review) review.push(`${file}:${index + 1}: ${item}`)
  }
  for (let index = 0; index < lines.length; index++) {
    if (!asked(index)) continue
    const line = lines[index]
    const next = index + 1 < lines.length && asked(index + 1) ? STARTS_WITH_POINTS.exec(lines[index + 1]) : null
    if (next && ENDS_IN_RECORD.test(line)) {
      const body = line.replace(/[ \t]+$/, '')
      const result = renumberLine(`${body} ${next[2]}`, map, mains)
      const moved = TRAILING_POINTS.exec(result.text)
      if (moved) {
        note(index, result)
        lines[index] = result.text.slice(0, moved.index) + line.slice(body.length)
        const rest = renumberLine(lines[index + 1].slice(next[0].length), map, mains)
        note(index + 1, rest)
        lines[index + 1] = next[1] + moved[1] + rest.text
        index++
        continue
      }
    }
    const result = renumberLine(line, map, mains)
    note(index, result)
    lines[index] = result.text
  }
  return { text: lines.join('\n'), changed, review }
}

/**
 * Files the renumbering skips: the map, the decisions scripts, the records themselves (the fold writes them renumbered), and the
 * checks' tests, whose examples name records on purpose, and signed module packages, whose bytes are signed.
 */
export function isRenumbered(file) {
  return isChecked(file)
    && !/(^|\/)scripts\/(decisions-map\.json|(decisions|decisions-renumber|decision-points)\.(mjs|d\.mts))$/.test(file)
    && !/(^|\/)test\/scripts\/decisions(-renumber)?\.test\.ts$/.test(file)
    && !/(^|\/)docs\/decisions\//.test(file)
    && !/\.shade-plugin\.json$/.test(file)
}

/** The lines each file added since `ref`: file → set of line numbers. */
export function addedLines(checkout, ref) {
  const diff = execFileSync('git', ['-C', checkout, 'diff', '-U0', '--no-color', ref, '--'], { encoding: 'utf8', maxBuffer: 1 << 28 })
  const added = new Map()
  let file
  for (const line of diff.split('\n')) {
    const path = /^\+\+\+ b\/(.*)$/.exec(line)
    if (path) {
      file = path[1]
      added.set(file, new Set())
      continue
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk && file) for (let n = 0; n < Number(hunk[2] ?? 1); n++) added.get(file).add(Number(hunk[1]) + n)
  }
  return added
}

/** A checkout renumbered: `{ files, changed, review }`. */
export function renumberCheckout(checkout, map, { dryRun = false, since } = {}) {
  const files = execFileSync('git', ['-C', checkout, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' })
    .split('\n').filter(Boolean)
  const submodules = new Set(execFileSync('git', ['-C', checkout, 'ls-files', '-s'], { encoding: 'utf8' })
    .split('\n').filter(entry => entry.startsWith('160000')).map(entry => entry.split('\t')[1]))
  const added = since ? addedLines(checkout, since) : undefined
  let remote = ''
  try {
    remote = execFileSync('git', ['-C', checkout, 'remote', 'get-url', 'origin'], { encoding: 'utf8' })
  } catch {
    // no remote: not a module's repository
  }
  const plugin = /shade-plugin-([a-z0-9-]+?)(?:\.git)?\s*$/.exec(remote)?.[1]
  const result = { files: 0, changed: 0, review: [] }
  for (const file of files) {
    if (submodules.has(file) || !isRenumbered(file)) continue
    if (added && !added.has(file)) continue
    let text
    try {
      text = readFileSync(join(checkout, file), 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    const done = renumberText(file, text, map, added?.get(file), plugin)
    result.review.push(...done.review)
    if (!done.changed) continue
    result.files++
    result.changed += done.changed
    if (!dryRun) writeFileSync(join(checkout, file), done.text)
  }
  return result
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2)
  const value = (flag) => {
    const i = args.indexOf(flag)
    return i < 0 ? undefined : args.splice(i, 2)[1]
  }
  const since = value('--since')
  const reviewFile = value('--review')
  const dryRun = args.includes('--dry-run')
  const checkouts = args.filter(arg => arg !== '--dry-run')
  if (!checkouts.length) {
    console.error('Usage: node scripts/decisions-renumber.mjs [--dry-run] [--since <ref>] [--review <file>] <checkout…>')
    process.exit(2)
  }
  const map = readMap()
  const review = []
  for (const checkout of checkouts) {
    const result = renumberCheckout(checkout, map, { dryRun, since })
    console.log(`${checkout}: ${result.changed} citations in ${result.files} files${dryRun ? ' (dry run)' : ''}, ${result.review.length} to review`)
    review.push(...result.review.map(entry => `${checkout}: ${entry}`))
  }
  if (reviewFile) writeFileSync(reviewFile, review.join('\n') + '\n')
  else for (const entry of review) console.log(entry)
}
