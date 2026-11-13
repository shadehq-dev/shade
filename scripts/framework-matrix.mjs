// The framework adapters against their framework's current major and its next one (decision 0009 point 7):
//
//   pnpm test:frameworks list                                   → the lines to run, as JSON (CI's matrix)
//   pnpm test:frameworks <next|nuxt|sveltekit> [current|next|<version>] [--e2e]
//
// A line is an adapter with one version of its framework: `current`, the one the lockfile installs; `next`, the newest
// version of the next major that pnpm may install (its newest release, else its newest pre-release), published at least
// `minimumReleaseAge` ago (pnpm-workspace.yaml), and none while the framework has no such version; or an exact version.
// For a line other than `current` it installs that version into the adapter's folder first (`pnpm add --save-dev`),
// which changes the adapter's package.json and pnpm-lock.yaml: in CI only (CI=true), on a checkout that is thrown
// away, never in a commit. Then it runs the adapter's typecheck and tests (with the rendering core's conformance suite)
// and, with --e2e, the browser tests of the render bundles (e2e/render-bundles.ts), which build each framework's page
// from its adapter's folder (the admin and the API built first, as for `pnpm test:e2e`).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareVersions } from '../shade/kernel/plugins/compat.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * Each adapter, its folder, and its framework's packages: the first decides the version, the others take the same
 * one (Nuxt and its kit are released together). React stays as locked for Next.js: when a Next.js major needs another
 * React, the line says so by failing.
 */
export const FRAMEWORKS = {
  next: { adapter: '@shadestack/next', folder: 'packages/next', packages: ['next'] },
  nuxt: { adapter: '@shadestack/nuxt', folder: 'packages/nuxt', packages: ['nuxt', '@nuxt/kit'] },
  sveltekit: { adapter: '@shadestack/sveltekit', folder: 'packages/sveltekit', packages: ['svelte'] }
}

/** The browser tests that render each framework's page (React, Vue, Svelte) from the adapters' folders, and its preview. */
export const E2E_SPECS = ['tests/render-frameworks.spec.ts', 'tests/render-deferred.spec.ts', 'tests/render-preview.spec.ts']

const VERSION = /^(\d+)\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const major = version => Number(VERSION.exec(version)?.[1])

/** The line from its argument: `current`, `next` or an exact version (never anything else: it goes to pnpm). */
export function lineOf(argument = 'current') {
  if (argument === 'current' || argument === 'next' || VERSION.test(argument)) return argument
  throw new Error(`${argument} is no line: give current, next or a version (17.0.0-canary.3)`)
}

/** pnpm-workspace.yaml's `minimumReleaseAge`, in minutes (0 without one). */
export function minimumReleaseAge(repo = root) {
  const yaml = readFileSync(join(repo, 'pnpm-workspace.yaml'), 'utf8')
  return Number(/^minimumReleaseAge:\s*(\d+)\s*$/m.exec(yaml)?.[1] ?? 0)
}

/**
 * The newest version of the major after `current` in a package's registry document (`versions`, `time`), not
 * deprecated and published at least `ageMinutes` before `now` (pnpm installs nothing newer); its newest release, else
 * its newest pre-release; null when there is none.
 */
export function nextMajorVersion(document, current, now = new Date(), ageMinutes = 0) {
  const wanted = major(current) + 1
  const latest = now.getTime() - ageMinutes * 60_000
  const candidates = Object.entries(document.versions ?? {})
    .filter(([version, manifest]) => VERSION.test(version) && major(version) === wanted && !manifest?.deprecated)
    .filter(([version]) => document.time?.[version] && Date.parse(document.time[version]) <= latest)
    .map(([version]) => version)
  // A release before any pre-release: a pre-release (a canary, a beta) only while the major has no release.
  const releases = candidates.filter(version => !version.includes('-'))
  return (releases.length ? releases : candidates).sort(compareVersions).pop() ?? null
}

/**
 * The majors below `current` that the adapter's peer range still promises (`^15.0.0 || ^16.0.0` with 16 installed
 * gives 15), each as its newest release, under the same age rule as `nextMajorVersion`; a major without a release is
 * left out.
 */
export function olderMajorVersions(document, range, current, now = new Date(), ageMinutes = 0) {
  const latest = now.getTime() - ageMinutes * 60_000
  const majors = [...new Set([...range.matchAll(/\^(\d+)\./g)].map(match => Number(match[1])))].filter(value => value < major(current))
  return majors.sort((a, b) => a - b).flatMap((wanted) => {
    const releases = Object.entries(document.versions ?? {})
      .filter(([version, manifest]) => VERSION.test(version) && !version.includes('-') && major(version) === wanted && !manifest?.deprecated)
      .filter(([version]) => document.time?.[version] && Date.parse(document.time[version]) <= latest)
      .map(([version]) => version)
    const newest = releases.sort(compareVersions).pop()
    return newest ? [newest] : []
  })
}

/** The adapter's peer range for its framework's first package (`^15.0.0 || ^16.0.0`). */
export function peerRange(framework, repo = root) {
  const { folder, packages } = FRAMEWORKS[framework]
  const manifest = JSON.parse(readFileSync(join(repo, folder, 'package.json'), 'utf8'))
  return manifest.peerDependencies?.[packages[0]] ?? ''
}

/** The version of a framework's first package installed in the adapter's folder. */
export function installedVersion(framework, repo = root) {
  const { folder, packages } = FRAMEWORKS[framework]
  const manifest = join(repo, folder, 'node_modules', ...packages[0].split('/'), 'package.json')
  if (!existsSync(manifest)) throw new Error(`${packages[0]} is not installed in ${folder}: run pnpm install`)
  return JSON.parse(readFileSync(manifest, 'utf8')).version
}

/** A package's document from npm's registry (every version with its publish time). */
async function registryDocument(name) {
  const answer = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`, { headers: { accept: 'application/json' } })
  if (!answer.ok) throw new Error(`npm's registry answered ${answer.status} for ${name}`)
  return answer.json()
}

/** The version a line installs, or null for `current` and for `next` when the framework has no next major yet. */
export async function versionOfLine(framework, line, { repo = root, now = new Date(), fetchDocument = registryDocument } = {}) {
  if (line === 'current') return null
  if (line !== 'next') return line
  const lead = FRAMEWORKS[framework].packages[0]
  return nextMajorVersion(await fetchDocument(lead), installedVersion(framework, repo), now, minimumReleaseAge(repo))
}

/**
 * The lines to run: every adapter's current line, its next one where the framework has a next major, and the newest
 * release of each older major its peer range still promises (so what the range promises is tested).
 */
export async function matrix(options = {}) {
  const { repo = root, now = new Date(), fetchDocument = registryDocument } = options
  const lines = []
  for (const framework of Object.keys(FRAMEWORKS)) {
    lines.push({ framework, line: 'current' })
    const version = await versionOfLine(framework, 'next', options)
    if (version) lines.push({ framework, line: 'next', version })
    const document = await fetchDocument(FRAMEWORKS[framework].packages[0])
    for (const older of olderMajorVersions(document, peerRange(framework, repo), installedVersion(framework, repo), now, minimumReleaseAge(repo))) {
      lines.push({ framework, line: older, version: older })
    }
  }
  return lines
}

/** pnpm's commands for a line: the install (unless `current`), the adapter's typecheck and tests, the browser tests. */
export function commandsOf(framework, version, { e2e = false } = {}) {
  const { adapter, packages } = FRAMEWORKS[framework]
  return [
    ...(version ? [['--filter', adapter, 'add', '--save-dev', ...packages.map(name => `${name}@${version}`)]] : []),
    ['--filter', adapter, 'typecheck'],
    ['--filter', adapter, 'test'],
    ...(e2e ? [['--filter', '@shadestack/e2e', 'e2e', ...E2E_SPECS]] : [])
  ]
}

/** Runs pnpm: the one running this script, else the one on the path. */
function pnpm(args) {
  const execPath = process.env.npm_execpath
  const options = { cwd: root, stdio: 'inherit' }
  if (execPath && /pnpm/i.test(execPath)) {
    return /\.[cm]?js$/.test(execPath) ? spawnSync(process.execPath, [execPath, ...args], options) : spawnSync(execPath, args, options)
  }
  return spawnSync('pnpm', args, { ...options, shell: process.platform === 'win32' })
}

async function main(args) {
  if (args[0] === 'list') {
    console.info(JSON.stringify(await matrix()))
    return 0
  }
  const framework = args[0]
  if (!Object.hasOwn(FRAMEWORKS, framework ?? '')) throw new Error(`Give a framework: ${Object.keys(FRAMEWORKS).join(', ')}, or list`)
  const rest = args.slice(1)
  const e2e = rest.includes('--e2e')
  const positional = rest.filter(arg => arg !== '--e2e')
  if (positional.length > 1) throw new Error(`Unknown argument ${positional[1]}`)
  const line = lineOf(positional[0])
  const version = await versionOfLine(framework, line)
  if (line === 'next' && !version) {
    console.info(`${FRAMEWORKS[framework].packages[0]} has no next major pnpm may install yet: nothing to run.`)
    return 0
  }
  if (version && process.env.CI !== 'true') {
    throw new Error(`Installing ${FRAMEWORKS[framework].packages.join(', ')} ${version} changes ${FRAMEWORKS[framework].folder}/package.json and pnpm-lock.yaml: CI only (CI=true, on a checkout that is thrown away). Locally, run the current line: pnpm test:frameworks ${framework}`)
  }
  console.info(`${FRAMEWORKS[framework].adapter} with ${FRAMEWORKS[framework].packages[0]} ${version ?? installedVersion(framework)}`)
  for (const command of commandsOf(framework, version, { e2e })) {
    const status = pnpm(command).status ?? 1
    if (status !== 0) return status
  }
  return 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
