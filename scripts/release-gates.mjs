// The release gates (decisions 0018 point 9 and 0005 point 1): every check that must pass before SHADE is released,
// as one command. The release workflow runs it before it publishes anything or pushes the image, and a failing gate
// stops the release.
//
//   pnpm release:gates [--tag v<version>] [--docs <shade-docs folder>] [--image <image>] [--out <folder>]
//                      [--only <gate,…>] [--skip <gate,…>] [--list]
//
// Every gate runs, also after one fails, and the report at the end names each with what it found: passed, failed,
// could not run (a missing tool, no network, no image: it holds the release as a failure does), or skipped (left out
// by --only or --skip, which the release workflow uses to run the image's gates in the job that builds the image), or
// warning (an advisory gate that did not pass: reported, never holding the release).
// Exit 0 when every gate that ran passed or warned, 1 otherwise.
//
// Most gates are SHADE's existing checks, run as they run on their own (`pnpm security:audit`, `pnpm security:scan`,
// `pnpm release:packages`, …). The gates no other check covers are here: the version is ready to release, the
// published packages all carry it (one release train) and their changelogs have its section, the dist-tag stays
// `next` until a v0.1.0 tag exists, the changelog has its section, every experimental part is on the docs' list, the
// shipped advisory list is recent, and the licences of what SHADE ships are known and allowed (with the list
// written out for the release).
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { pnpm } from './pnpm.mjs'
import { distTagProblems, gitTags, workspacePackages } from './release-packages.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

/** The docs' pages the gates read, inside a shade-docs checkout. */
export const DOCS_CHANGELOG = 'content/7.project/3.changelog.md'
export const DOCS_EXPERIMENTAL = 'content/4.developers/3.modules/12.experimental-parts.md'
/** The advisory list the approval's vulnerability check reads, shipped with each release (decision 0005 point 1). */
export const SHIPPED_ADVISORIES = 'shade/modules/packages/packages/server/advisories.ts'
/** How old the shipped advisory list may be on the day of a release. */
export const ADVISORY_LIST_DAYS = 14
/** The licences reviewed by a person, for a package whose licence is not on the allowed list. */
export const LICENCE_REVIEW = 'licence-review.json'
/** The packages SHADE ships: the three on npm and the two the image runs. Their production dependencies are checked. */
export const SHIPPED_PACKAGES = ['@shadestack/core', '@shadestack/module-sdk', '@shadestack/svg', '@shadestack/api', '@shadestack/admin']

/**
 * The licences allowed in what SHADE ships under Apache-2.0 without a person's review: permissive licences, the public
 * domain dedications, the licences of data (caniuse's CC-BY-4.0) and MPL-2.0, whose copyleft covers only the files of
 * the package itself, which SHADE ships unchanged.
 */
export const ALLOWED_LICENCES = new Set(['0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'BSD-2-Clause', 'BSD-3-Clause', 'CC-BY-4.0', 'CC0-1.0', 'ISC',
  'MIT', 'MIT-0', 'MPL-2.0', 'Python-2.0', 'Unlicense', 'Zlib'])

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * What stops `version` from being released: not a version, a tag that names another one, or no dated release in the
 * SDK contract's `releases` (decision 0012: the date is set when the version is released, and the SDK's changelog is
 * written from it).
 */
export function versionProblems({ version, tag, contract }) {
  const problems = []
  if (!SEMVER.test(version)) problems.push(`SHADE_VERSION ${version} is not a version (major.minor.patch, with an optional -prerelease)`)
  if (tag && tag !== `v${version}`) problems.push(`the tag ${tag} does not match SHADE_VERSION ${version}: tag v${version}`)
  const release = contract?.releases?.[version]
  if (!release) problems.push(`shade/module-sdk/contract.json has no release ${version} in "releases"`)
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(release.date ?? '')) problems.push(`shade/module-sdk/contract.json's release ${version} has no date: set "date" to the release day and run pnpm sdk:changelog`)
  return problems
}

/**
 * What the changelog (shade-docs `content/7.project/3.changelog.md`) misses for `version`: its section (`## <version>`),
 * one that no longer says it is not released, and in it the check of Better Auth's advisories (decision 0005 point 1).
 */
export function changelogProblems(version, changelog) {
  const heading = new RegExp(`^## ${escape(version)}(?![\\w.-])(.*)$`, 'm').exec(changelog)
  if (!heading) return [`the changelog has no section "## ${version}"`]
  const problems = []
  if (/not released/i.test(heading[1])) problems.push(`the changelog's section "## ${version}${heading[1]}" still says it is not released: give it the release day`)
  const rest = changelog.slice(heading.index + heading[0].length)
  const next = rest.search(/^## /m)
  const section = next < 0 ? rest : rest.slice(0, next)
  if (!/Better Auth/.test(section)) problems.push(`the changelog's section for ${version} does not record the check of Better Auth's advisories (pnpm advisories:better-auth: the date, the version and why each advisory does or doesn't touch SHADE)`)
  return problems
}

/**
 * What stops the release train: a published package whose version is not SHADE's — the published packages move
 * together, one version in one commit (decision 0012 point 7; `pnpm release:packages --bump` moves them) — or
 * whose CHANGELOG.md, when it has one, has no section for the release's version.
 */
export function trainProblems(workspace, version, repo = root) {
  const problems = []
  for (const each of workspace.filter(each => each.manifest.publishConfig)) {
    if (each.manifest.version !== version) problems.push(`${each.manifest.name} is ${each.manifest.version}; the train is ${version}, and every published package moves with SHADE (decision 0012 point 7)`)
    const changelog = join(repo, each.folder, 'CHANGELOG.md')
    if (existsSync(changelog) && !new RegExp(`^## ${escape(version)}(?![\\w.-])`, 'm').test(readFileSync(changelog, 'utf8'))) {
      problems.push(`${each.manifest.name}: its CHANGELOG.md has no section "## ${version}"`)
    }
  }
  return problems
}

/** The names a page writes as code (`name`, also the first word of `name(…)` or `name: …`). */
const codeNames = page => new Set([...page.matchAll(/`([A-Za-z_$][\w$]*)/g)].map(match => match[1]))

/**
 * What the docs' list of experimental parts (shade-docs `content/4.developers/3.modules/12.experimental-parts.md`)
 * gets wrong against the SDK contract: an experimental manifest part or admin component it doesn't name, and a row of
 * its manifest table for a part that is stable or removed. The SDK's other names are grouped on the page by part, with
 * their main names only, so they are not checked one by one.
 */
export function experimentalProblems(contract, page) {
  const problems = []
  const named = codeNames(page)
  const groups = { 'manifest': 'manifest part', 'admin host components': 'admin component' }
  for (const [entry, kind] of Object.entries(groups)) {
    for (const [name, promised] of Object.entries(contract.entries?.[entry] ?? {})) {
      if (promised.experimental && !promised.removed && !named.has(name)) problems.push(`the ${kind} \`${name}\` is experimental in contract.json but not on the experimental parts page`)
    }
  }
  const start = page.search(/^## Manifest parts\s*$/m)
  if (start >= 0) {
    const rest = page.slice(start).split('\n').slice(1)
    const end = rest.findIndex(line => line.startsWith('## '))
    const manifest = contract.entries?.manifest ?? {}
    for (const line of end < 0 ? rest : rest.slice(0, end)) {
      if (!line.startsWith('|')) continue
      const first = line.split('|')[1] ?? ''
      for (const name of codeNames(first)) {
        const promised = manifest[name]
        if (promised && (!promised.experimental || promised.removed)) problems.push(`the manifest part \`${name}\` is listed as experimental, but contract.json has it ${promised.removed ? `removed in ${promised.removed}` : 'stable'}`)
      }
    }
  }
  return problems
}

/** The date (`asOf`) of the shipped advisory list, from its source. */
export function advisoryListDate(source) {
  return /asOf:\s*'(\d{4}-\d{2}-\d{2})'/.exec(source)?.[1] ?? null
}

/** What is wrong with the shipped advisory list's date on `today` (YYYY-MM-DD): none, or older than `days`. */
export function advisoryListProblems(asOf, today, days = ADVISORY_LIST_DAYS) {
  if (!asOf) return [`${SHIPPED_ADVISORIES} has no asOf date`]
  const age = Math.round((Date.parse(today) - Date.parse(asOf)) / 86_400_000)
  if (age > days) return [`the shipped advisory list is from ${asOf}, ${age} days ago: bring it up to date (${SHIPPED_ADVISORIES}) and set asOf; it may be ${days} days old at most`]
  return []
}

/** Whether an SPDX expression (`MIT`, `(MIT OR Apache-2.0)`, `Apache-2.0 AND LGPL-3.0-or-later`) is allowed. */
export function licenceAllowed(expression, allowed = ALLOWED_LICENCES) {
  let text = String(expression ?? '').trim()
  while (/^\(.*\)$/.test(text)) text = text.slice(1, -1).trim()
  if (/ OR /i.test(text)) return text.split(/ OR /i).some(part => licenceAllowed(part, allowed))
  if (/ AND /i.test(text)) return text.split(/ AND /i).every(part => licenceAllowed(part, allowed))
  return allowed.has(text)
}

/**
 * The licence list (`pnpm licenses list --prod --json`: licence → packages) as rows, and the rows whose licence is not
 * allowed and not reviewed (`licence-review.json`: name → `{ licence, reason, reviewed }`, the licence as listed). A
 * review holds only for the licence it names, so a package that changes its licence is checked again.
 */
export function judgeLicences(listed, reviewed = {}) {
  const rows = Object.entries(listed ?? {}).flatMap(([licence, packages]) => packages.flatMap(each =>
    (each.versions ?? [each.version]).map(version => ({ name: each.name, version, licence }))))
  rows.sort((a, b) => a.name.localeCompare(b.name) || String(a.version).localeCompare(String(b.version)))
  const failing = rows.filter(row => !licenceAllowed(row.licence) && !(reviewed[row.name]?.licence === row.licence && reviewed[row.name]?.reason))
  return { rows, failing }
}

/** The folder whose node_modules holds the install (SHADE's own, or the SHADE workspace's around it). */
export function installRoot(repo = root) {
  for (let folder = repo; ; folder = dirname(folder)) {
    if (existsSync(join(folder, 'node_modules', '.pnpm'))) return folder
    if (dirname(folder) === folder) return repo
  }
}

const passed = () => ({ status: 'passed', lines: [] })
const verdict = problems => ({ status: problems.length ? 'failed' : 'passed', lines: problems })
const notRun = line => ({ status: 'not run', lines: [line] })

/** A command's exit as a gate's: 0 passed, 1 failed, anything else (or no start) could not run. */
function exited(result, what) {
  if (result.error) return notRun(`${what} could not start: ${result.error.message}`)
  if (result.status === 0) return passed()
  return result.status === 1 ? { status: 'failed', lines: [`${what} failed: its output is above`] } : notRun(`${what} could not run (exit ${result.status}): its output is above`)
}

const node = (script, args, cwd) => exited(spawnSync(process.execPath, [script, ...args], { cwd, stdio: 'inherit', env: { ...process.env, MSYS_NO_PATHCONV: '1' } }), `node ${script} ${args.join(' ')}`.trim())
const pnpmRun = (args, cwd) => exited(pnpm(args, { cwd, stdio: 'inherit' }), `pnpm ${args.join(' ')}`)
const docsFile = (ctx, file) => ctx.docs && existsSync(join(ctx.docs, file)) ? readFileSync(join(ctx.docs, file), 'utf8') : null
const noDocs = file => notRun(`no shade-docs checkout with ${file}: give it with --docs <folder>`)
/**
 * The native install (decision 0005 point 8): `nix flake check` builds the package (its dependency hash checked
 * against pnpm-lock.yaml on the way) and runs the module's check and the VM test. Where Nix is not installed (it needs
 * Linux, or WSL2 on Windows), it says so and is skipped.
 */
export function nixCheck(repo, spawn = spawnSync) {
  const nix = args => spawn('nix', ['--extra-experimental-features', 'nix-command flakes', ...args], { cwd: repo, stdio: 'inherit' })
  if (nix(['--version']).error) return { status: 'skipped', lines: ['no Nix here: the native package and its VM test were not checked (Nix runs on Linux, or WSL2 on Windows)'] }
  return exited(nix(['flake', 'check', '-L']), 'nix flake check')
}

/** A gate's result while what it checks is experimental: not passing is a warning, which does not hold the release. */
export function advisory(result) {
  if (result.status !== 'failed' && result.status !== 'not run') return result
  return { status: 'warning', lines: [...result.lines, 'not a release gate while the native install is experimental (decision 0005 point 8)'] }
}

const needsImage = () => notRun('needs the built image: docker build -f apps/api/Dockerfile -t shade . and then --image shade')

/**
 * The gates, in the order they run: the quick ones first, then the scans, the packages and the tests, then the image.
 * `needs` says what a gate uses beyond Node and the install: `docs` (a shade-docs checkout), `network`, `docker`,
 * `image` (a built image), `services` (the tests' Postgres and Redis, which they start in Docker), `nix`.
 */
export const GATES = [
  {
    name: 'version', checks: 'SHADE_VERSION is a version, the tag matches it, and the SDK contract dates its release', needs: [],
    run: ctx => verdict(versionProblems({ version: ctx.version, tag: ctx.tag, contract: readJson(join(ctx.repo, 'shade/module-sdk/contract.json')) }))
  },
  {
    name: 'train', checks: 'every published package carries SHADE\'s version — one release train — and its changelog has the release\'s section', needs: [],
    run: ctx => verdict(trainProblems(workspacePackages(ctx.repo), ctx.version, ctx.repo))
  },
  {
    name: 'dist-tag', checks: 'the dist-tag: everything stays on next until a v0.1.0 tag exists; latest only from a stable 0.1.0', needs: [],
    run: ctx => verdict(distTagProblems(ctx.version, gitTags(ctx.repo)))
  },
  {
    name: 'changelog', checks: 'the changelog has the release\'s section, dated, with the check of Better Auth\'s advisories', needs: ['docs'],
    run: (ctx) => {
      const changelog = docsFile(ctx, DOCS_CHANGELOG)
      return changelog === null ? noDocs(DOCS_CHANGELOG) : verdict(changelogProblems(ctx.version, changelog))
    }
  },
  {
    name: 'experimental', checks: 'every experimental manifest part and admin component is on the docs\' list, and no stable one', needs: ['docs'],
    run: (ctx) => {
      const page = docsFile(ctx, DOCS_EXPERIMENTAL)
      return page === null ? noDocs(DOCS_EXPERIMENTAL) : verdict(experimentalProblems(readJson(join(ctx.repo, 'shade/module-sdk/contract.json')), page))
    }
  },
  {
    name: 'advisory-list', checks: `the advisory list shipped for plugin approvals is at most ${ADVISORY_LIST_DAYS} days old`, needs: [],
    run: ctx => verdict(advisoryListProblems(advisoryListDate(readFileSync(join(ctx.repo, SHIPPED_ADVISORIES), 'utf8')), ctx.today))
  },
  {
    name: 'licences', checks: 'every production dependency of what SHADE ships has an allowed or reviewed licence; writes licences.json', needs: [],
    run: (ctx) => {
      const listed = pnpm(['licenses', 'list', '--prod', '--json', ...SHIPPED_PACKAGES.flatMap(name => ['--filter', name])], { cwd: installRoot(ctx.repo), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      let list
      try {
        list = JSON.parse(listed.stdout)
      } catch {
        return notRun(`pnpm licenses list could not run: ${(listed.stderr || listed.stdout || listed.error?.message || '').trim()}`)
      }
      const review = existsSync(join(ctx.repo, LICENCE_REVIEW)) ? readJson(join(ctx.repo, LICENCE_REVIEW)).packages ?? {} : {}
      const { rows, failing } = judgeLicences(list, review)
      mkdirSync(ctx.out, { recursive: true })
      writeFileSync(join(ctx.out, 'licences.json'), `${JSON.stringify(rows, null, 2)}\n`)
      const names = [...new Map(failing.map(row => [`${row.name} ${row.licence}`, row])).values()]
      return {
        status: failing.length ? 'failed' : 'passed',
        lines: [`${rows.length} packages listed in ${join(ctx.out, 'licences.json')}`,
          ...names.map(row => `${row.name}@${row.version}: ${row.licence}, not on the allowed list: review it and record why in ${LICENCE_REVIEW}, or replace the package`)]
      }
    }
  },
  { name: 'audit', checks: 'npm\'s advisories: no high or critical one without a reason (pnpm security:audit)', needs: ['network'], run: ctx => node('scripts/dependency-audit.mjs', [], ctx.repo) },
  { name: 'better-auth', checks: 'no unreviewed Better Auth advisory for the pinned version (pnpm advisories:better-auth)', needs: ['network'], run: ctx => node('scripts/better-auth-advisories.mjs', [], ctx.repo) },
  { name: 'secrets', checks: 'gitleaks over the whole history (pnpm security:scan secrets)', needs: ['docker'], run: ctx => node('scripts/security-scan.mjs', ['secrets'], ctx.repo) },
  { name: 'osv', checks: 'OSV-Scanner over every lockfile (pnpm security:scan deps)', needs: ['docker', 'network'], run: ctx => node('scripts/security-scan.mjs', ['deps'], ctx.repo) },
  { name: 'semgrep', checks: 'Semgrep\'s ERROR rules (pnpm security:scan code)', needs: ['docker', 'network'], run: ctx => node('scripts/security-scan.mjs', ['code'], ctx.repo) },
  { name: 'hadolint', checks: 'every Dockerfile (pnpm security:scan dockerfile)', needs: ['docker'], run: ctx => node('scripts/security-scan.mjs', ['dockerfile'], ctx.repo) },
  { name: 'trivy-config', checks: 'Trivy\'s misconfiguration scan (pnpm security:scan config)', needs: ['docker', 'network'], run: ctx => node('scripts/security-scan.mjs', ['config'], ctx.repo) },
  {
    name: 'packages', checks: 'every package packed and checked: version, licence, contracts, no secrets in the packed files, loads on Node (pnpm release:packages)', needs: [],
    run: ctx => node('scripts/release-packages.mjs', ['--dry-run'], ctx.repo)
  },
  {
    name: 'nix', checks: 'the native install: its package built and its checks run (nix flake check); advisory while experimental', needs: ['nix'],
    run: ctx => advisory(nixCheck(ctx.repo))
  },
  { name: 'lint', checks: 'pnpm lint', needs: [], run: ctx => pnpmRun(['lint'], ctx.repo) },
  { name: 'typecheck', checks: 'pnpm typecheck', needs: [], run: ctx => pnpmRun(['typecheck'], ctx.repo) },
  { name: 'tests', checks: 'every test, the access-control table and the threat models\' tests among them (pnpm test)', needs: ['services'], run: ctx => pnpmRun(['test'], ctx.repo) },
  {
    name: 'image', checks: 'Trivy on the image: no high or critical vulnerability with a fix (pnpm security:scan image)', needs: ['docker', 'network', 'image'],
    run: ctx => ctx.image ? node('scripts/security-scan.mjs', ['image', ctx.image], ctx.repo) : needsImage()
  },
  {
    name: 'sbom', checks: 'the image\'s software bill of materials, written as sbom.cdx.json (CycloneDX, by Trivy)', needs: ['docker', 'network', 'image'],
    run: ctx => ctx.image ? node('scripts/security-scan.mjs', ['sbom', ctx.image, join(ctx.out, 'sbom.cdx.json')], ctx.repo) : needsImage()
  },
  {
    name: 'smoke', checks: 'the image started with the deployment template\'s settings (pnpm deploy:smoke)', needs: ['docker', 'image'],
    run: ctx => ctx.image ? node('scripts/deploy-smoke.mjs', ['--image', ctx.image], ctx.repo) : needsImage()
  }
]

/** The gates to run from `--only` and `--skip` (comma-separated names); throws on a name no gate has. */
export function chooseGates(only, skip, gates = GATES) {
  const names = list => (list ?? '').split(',').map(name => name.trim()).filter(Boolean)
  const known = new Set(gates.map(gate => gate.name))
  const unknown = [...names(only), ...names(skip)].filter(name => !known.has(name))
  if (unknown.length) throw new Error(`No gate ${unknown.join(', ')}: the gates are ${[...known].join(', ')}`)
  const picked = names(only)
  const left = new Set(names(skip))
  return gates.map(gate => ({ gate, run: (!picked.length || picked.includes(gate.name)) && !left.has(gate.name) }))
}

/** Runs the chosen gates, every one also after a failure; the results, in order. */
export function runGates(chosen, ctx, log = console.info) {
  const results = []
  for (const { gate, run } of chosen) {
    if (!run) {
      results.push({ name: gate.name, checks: gate.checks, status: 'skipped', lines: [] })
      continue
    }
    log(`\n── gate ${gate.name}: ${gate.checks}`)
    let result
    try {
      result = gate.run(ctx)
    } catch (error) {
      result = notRun(error instanceof Error ? error.message : String(error))
    }
    for (const line of result.lines) log(`   ${line}`)
    results.push({ name: gate.name, checks: gate.checks, ...result })
  }
  return results
}

/** The report of a run: one line per gate, the reasons under each that did not pass, and the verdict. */
export function report(results, version) {
  const width = Math.max(...results.map(result => result.name.length))
  const lines = [`Release gates for SHADE ${version}:`]
  for (const result of results) {
    lines.push(`  ${result.status.padEnd(9)} ${result.name.padEnd(width)}  ${result.checks}`)
    if (result.status !== 'passed') for (const line of result.lines) lines.push(`  ${' '.repeat(9)} ${' '.repeat(width)}  - ${line}`)
  }
  const held = results.filter(result => result.status === 'failed' || result.status === 'not run')
  const skipped = results.filter(result => result.status === 'skipped')
  lines.push(held.length
    ? `\nNot ready to release: ${held.map(result => result.name).join(', ')} did not pass.`
    : `\nEvery gate that ran passed${skipped.length ? ` (skipped here: ${skipped.map(result => result.name).join(', ')})` : ''}.`)
  return { text: lines.join('\n'), ok: held.length === 0 }
}

function main() {
  const { values } = parseArgs({
    options: {
      tag: { type: 'string' }, docs: { type: 'string' }, image: { type: 'string' }, out: { type: 'string' },
      only: { type: 'string' }, skip: { type: 'string' }, list: { type: 'boolean' }
    }
  })
  if (values.list) {
    for (const gate of GATES) console.log(`${gate.name.padEnd(14)} ${gate.checks}${gate.needs.length ? ` [needs ${gate.needs.join(', ')}]` : ''}`)
    return 0
  }
  const version = /SHADE_VERSION = '([^']+)'/.exec(readFileSync(join(root, 'shade/kernel/version.ts'), 'utf8'))?.[1] ?? '(none)'
  const sibling = resolve(root, '../docs')
  const ctx = {
    repo: root,
    version,
    tag: values.tag,
    docs: values.docs ? resolve(values.docs) : existsSync(join(sibling, DOCS_CHANGELOG)) ? sibling : null,
    image: values.image,
    out: resolve(values.out ?? join(tmpdir(), `shade-release-${version}`)),
    today: new Date().toISOString().slice(0, 10)
  }
  const results = runGates(chooseGates(values.only, values.skip), ctx)
  const { text, ok } = report(results, version)
  console.info(`\n${text}`)
  return ok ? 0 : 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    process.exitCode = main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
