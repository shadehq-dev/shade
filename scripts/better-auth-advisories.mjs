// Better Auth's security advisories against the pinned version (decision 0069, point 3): run before each release
// (`pnpm advisories:better-auth`, the release steps of 0046). It asks GitHub for every advisory on Better Auth's
// repository and in the GitHub Advisory Database for the Better Auth packages SHADE installs (pnpm-lock.yaml), keeps
// those that cover an installed version, and fails when one of them is not named in decision 0069's advisory check: such an advisory has
// not been reviewed. It needs the network, so it is not part of `pnpm test`; its logic is tested offline
// (better-auth-advisories.test.ts). Set GITHUB_TOKEN to raise GitHub's limit of 60 requests an hour.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
export const DECISION = 'docs/decisions/0069-better-auth-within-bounds.md'

/**
 * The Better Auth packages installed, with their versions, from pnpm's lockfile: the ones SHADE depends on (pinned
 * exactly, decision 0069) and the ones they bring (`@better-auth/core`, the database adapters, `@better-auth/utils`),
 * because an advisory can name any of them (GHSA-44jh-23m7-hpcf names `@better-auth/drizzle-adapter`).
 */
export function installedPackages(lockfile) {
  const found = {}
  for (const [, name, version] of lockfile.matchAll(/^ {2}'?((?:@better-auth\/[a-z0-9-]+)|better-auth)@(\d[^('\s:]*)/gm)) {
    found[name] = [...new Set([...(found[name] ?? []), version])].sort(compareVersions)
  }
  return found
}

/** A version as numbers and its prerelease parts (`1.7.0-beta.4` → [1, 7, 0], ['beta', 4]). */
function parse(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version.trim())
  if (!match) throw new Error(`Not a version: "${version}"`)
  const pre = match[4] ? match[4].split('.').map(part => (/^\d+$/.test(part) ? Number(part) : part)) : []
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre }
}

/** Compares two versions as semver does: -1, 0 or 1; a prerelease comes before its release. */
export function compareVersions(a, b) {
  const x = parse(a)
  const y = parse(b)
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] < y.core[i] ? -1 : 1
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i]
    const q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    return p < q ? -1 : 1
  }
  return 0
}

/**
 * Whether a version is in an advisory's vulnerable range, as GitHub writes them: comparators joined by commas
 * (`>= 1.4.0, < 1.4.6`, `< 1.7.7`, `<= 1.6.10`, `= 1.7.6`), alternatives by `||`. An unreadable range counts as
 * covering the version, so it is looked at rather than skipped.
 */
export function inRange(version, range) {
  if (!range?.trim()) return true
  try {
    return range.split('||').some(alternative => alternative.split(',').map(part => part.trim()).filter(Boolean).every((comparator) => {
      const match = /^(>=|<=|>|<|=)?\s*(\S+)$/.exec(comparator)
      if (!match) throw new Error(comparator)
      const order = compareVersions(version, match[2])
      return { '>=': order >= 0, '<=': order <= 0, '>': order > 0, '<': order < 0, '=': order === 0 }[match[1] ?? '=']
    }))
  } catch {
    return true
  }
}

/**
 * The advisories that cover an installed version, from GitHub's two lists in one shape: `{ id, summary, severity,
 * published, packages }`. Both name their packages and vulnerable ranges in `vulnerabilities`; the same advisory on
 * both lists is kept once. Withdrawn advisories are left out. Both lists hold only Better Auth's advisories (its
 * repository's, and the Advisory Database's asked for its packages), so one without `vulnerabilities`, or with a
 * package it doesn't name, counts as covering `better-auth` (in its range, or every version without one): it shows as
 * UNREVIEWED until decision 0069 names it, rather than being dropped.
 */
export function covering(advisories, installed) {
  const found = new Map()
  for (const advisory of advisories) {
    if (advisory.withdrawn_at) continue
    const id = advisory.ghsa_id
    const vulnerabilities = Array.isArray(advisory.vulnerabilities) && advisory.vulnerabilities.length ? advisory.vulnerabilities : [{}]
    const packages = vulnerabilities.flatMap((vulnerability) => {
      const name = typeof vulnerability?.package?.name === 'string' && vulnerability.package.name.trim() ? vulnerability.package.name.trim() : 'better-auth'
      return (installed[name] ?? [])
        .filter(version => inRange(version, vulnerability?.vulnerable_version_range))
        .map(version => `${name}@${version}`)
    })
    if (!id || !packages.length) continue
    const known = found.get(id)
    found.set(id, { id, summary: advisory.summary ?? '', severity: advisory.severity ?? '', published: advisory.published_at ?? '', packages: [...new Set([...(known?.packages ?? []), ...packages])].sort() })
  }
  return [...found.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** The GHSA ids a decision record names. */
export const namedIn = record => new Set(record.match(/GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/g) ?? [])

async function fetchAll(url, token) {
  const headers = { 'accept': 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  const all = []
  for (let next = url; next;) {
    const response = await fetch(next, { headers })
    if (!response.ok) throw new Error(`${next}: GitHub answered ${response.status} ${await response.text().catch(() => '')}`.trim())
    all.push(...await response.json())
    next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1] ?? null
  }
  return all
}

async function main() {
  const installed = installedPackages(readFileSync(`${root}pnpm-lock.yaml`, 'utf8'))
  if (!installed['better-auth']) throw new Error('pnpm-lock.yaml installs no better-auth')
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''
  // The Advisory Database is asked by package name (it does not filter by version); the ranges are checked here.
  const [repository, database] = await Promise.all([
    fetchAll('https://api.github.com/repos/better-auth/better-auth/security-advisories?state=published&per_page=100', token),
    fetchAll(`https://api.github.com/advisories?ecosystem=npm&per_page=100&affects=${encodeURIComponent(Object.keys(installed).join(','))}`, token)
  ])
  const found = covering([...repository, ...database], installed)
  const named = namedIn(readFileSync(`${root}${DECISION}`, 'utf8'))
  const unreviewed = found.filter(advisory => !named.has(advisory.id))
  const versions = Object.entries(installed).map(([name, list]) => `${name}@${list.join('|')}`).join(', ')
  console.log(`Installed: ${versions}.`)
  console.log(`${repository.length} advisories on Better Auth's repository, ${database.length} in the GitHub Advisory Database for these packages; ${found.length} cover an installed version.`)
  for (const advisory of found) {
    console.log(`${named.has(advisory.id) ? 'reviewed  ' : 'UNREVIEWED'} ${advisory.id} (${advisory.severity}, ${advisory.published.slice(0, 10)}) ${advisory.packages.join(', ')}: ${advisory.summary}`)
  }
  if (unreviewed.length) {
    console.error(`\n${unreviewed.length} advisory(ies) cover an installed version and are not in ${DECISION}. Review each against the parts SHADE uses, record it there and in the release notes, and hold the release when one touches SHADE.`)
    process.exitCode = 1
  } else {
    console.log(`\nEvery advisory that covers an installed version is in ${DECISION}'s advisory check. Record this check in the release notes.`)
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    console.error('The advisories could not be read: check them by hand (decision 0069, point 3) before releasing.')
    process.exitCode = 2
  })
}
