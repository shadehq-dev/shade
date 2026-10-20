// Known vulnerabilities in what SHADE installs (decision 0071, point 4): `pnpm audit --prod` on the lockfile, failing
// on a high or critical advisory that has no recorded reason. A reason is recorded in `dependency-audit.json` next
// to the lockfile, by the advisory's GHSA id, for the projects it may reach (`importers`, the first step of pnpm's
// paths); a finding through any other project still fails. Reasons whose advisory is gone are listed, to be removed.
//
//   node scripts/dependency-audit.mjs [--dir <folder with the lockfile>] [--input <saved pnpm audit --json>]
//
// Exit 0: nothing unreviewed; 1: an unreviewed high or critical advisory; 2: the audit could not run (no network).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

/** The severities that fail the check. */
export const FAILING = new Set(['high', 'critical'])

/** How long a recorded reason holds: after 3 months without a new `reviewed` date it no longer covers the advisory. */
export const REVIEW_DAYS = 92

/** Whether a reason reviewed on `reviewed` (YYYY-MM-DD) is due again on `today` (or has no date at all). */
export function reviewDue(reviewed, today) {
  const time = Date.parse(`${reviewed ?? ''}T00:00:00Z`)
  return Number.isNaN(time) || Date.parse(`${today}T00:00:00Z`) - time > REVIEW_DAYS * 86_400_000
}

/**
 * What an audit (`pnpm audit --json`) finds, judged against the recorded reasons: `failing` (high or critical, no
 * reason covering every path, or one not reviewed in the last 3 months: `due`), `reviewed` (covered by a reason),
 * `minor` (moderate and below, shown only) and `stale` (reasons for advisories no longer found).
 */
export function judge(audit, reasons, today = new Date().toISOString().slice(0, 10)) {
  const failing = []
  const reviewed = []
  const minor = []
  const found = new Set()
  for (const advisory of Object.values(audit?.advisories ?? {})) {
    const id = advisory.github_advisory_id ?? String(advisory.id)
    found.add(id)
    const paths = (advisory.findings ?? []).flatMap(finding => finding.paths ?? [])
    const entry = { id, severity: advisory.severity, module: advisory.module_name, title: advisory.title, paths }
    if (!FAILING.has(advisory.severity)) {
      minor.push(entry)
      continue
    }
    const reason = reasons[id]
    const importers = new Set(reason?.importers ?? [])
    const outside = paths.filter(path => !importers.has(path.split('>')[0]))
    const due = Boolean(reason?.reason) && reviewDue(reason.reviewed, today)
    if (reason?.reason && paths.length && !outside.length && !due) reviewed.push({ ...entry, reason: reason.reason })
    else failing.push({ ...entry, paths: reason && !due ? outside : paths, ...(due ? { due: reason.reviewed ?? 'never' } : {}) })
  }
  const stale = Object.keys(reasons).filter(id => !found.has(id))
  return { failing, reviewed, minor, stale }
}

/** The recorded reasons in `dir` (`dependency-audit.json`), or none. */
export function readReasons(dir) {
  const file = join(dir, 'dependency-audit.json')
  if (!existsSync(file)) return {}
  const { advisories } = JSON.parse(readFileSync(file, 'utf8'))
  return advisories ?? {}
}

function main() {
  const { values } = parseArgs({ options: { dir: { type: 'string', default: '.' }, input: { type: 'string' } } })
  const dir = resolve(values.dir)
  let audit
  if (values.input) {
    audit = JSON.parse(readFileSync(values.input, 'utf8'))
  } else {
    // pnpm exits 1 when it finds anything; the JSON says what.
    const run = spawnSync('pnpm', ['audit', '--prod', '--json'], { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 })
    try {
      audit = JSON.parse(run.stdout)
    } catch {
      console.error(`pnpm audit could not run in ${dir}:\n${run.stderr || run.stdout}`)
      process.exit(2)
    }
    if (audit.error) {
      console.error(`pnpm audit could not run in ${dir}: ${audit.error.message ?? JSON.stringify(audit.error)}`)
      process.exit(2)
    }
  }
  const { failing, reviewed, minor, stale } = judge(audit, readReasons(dir))
  for (const entry of minor) console.log(`${entry.severity.padEnd(8)} ${entry.id} ${entry.module}: ${entry.title}`)
  for (const entry of reviewed) console.log(`reviewed ${entry.id} ${entry.module} (${entry.severity}): ${entry.reason}`)
  for (const id of stale) console.log(`stale    ${id}: no longer found; remove it from dependency-audit.json`)
  for (const entry of failing) {
    console.error(`FAIL     ${entry.id} ${entry.module} (${entry.severity}): ${entry.title}${entry.due ? ` (reason last reviewed ${entry.due}: check it again and update "reviewed")` : ''}`)
    for (const path of entry.paths.slice(0, 5)) console.error(`           ${path}`)
  }
  console.log(failing.length
    ? `\n${failing.length} high or critical advisory(ies) without a recorded reason: upgrade, or record why it doesn't reach SHADE in dependency-audit.json.`
    : '\nNo high or critical advisory without a recorded reason.')
  process.exit(failing.length ? 1 : 0)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main()
