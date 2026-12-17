import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  advisory, advisoryListDate, advisoryListProblems, changelogProblems, chooseGates, experimentalProblems, GATES, judgeLicences, licenceAllowed,
  nixCheck, report, runGates, trainProblems, versionProblems
} from '../../scripts/release-gates.mjs'

/*
 * The release gates (decisions 0018 point 9 and 0005 point 1; `pnpm release:gates`): the checks a release must pass,
 * every one run, the report naming which failed. The gates that reuse SHADE's other checks (the scans, the audit, the
 * packages, the tests) are tested where those live; here are the gates written for the release, each passing and
 * failing, and the runner.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n')

describe('the version gate', () => {
  const contract = (date: string | null) => ({ releases: { '0.1.0': { date } } })

  it('passes a version with a dated release in the SDK contract and a matching tag', () => {
    expect(versionProblems({ version: '0.1.0', tag: 'v0.1.0', contract: contract('2026-12-01') })).toEqual([])
    expect(versionProblems({ version: '0.1.0', contract: contract('2026-12-01') })).toEqual([])
  })

  it('fails another tag, a release without a date, a version the contract does not have, and no version', () => {
    expect(versionProblems({ version: '0.1.0', tag: 'v0.1.1', contract: contract('2026-12-01') })).toEqual(['the tag v0.1.1 does not match SHADE_VERSION 0.1.0: tag v0.1.0'])
    expect(versionProblems({ version: '0.1.0', contract: contract(null) })[0]).toMatch(/release 0\.1\.0 has no date/)
    expect(versionProblems({ version: '0.2.0', contract: contract('2026-12-01') })).toEqual(['shade/module-sdk/contract.json has no release 0.2.0 in "releases"'])
    expect(versionProblems({ version: 'next', contract: contract('2026-12-01') })[0]).toMatch(/is not a version/)
  })
})

describe('the release-train gate (decision 0012 point 7)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shade-train-test-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const pkg = (version: string, changelog?: string) => {
    put(`packages/a/package.json`, JSON.stringify({ name: '@x/a', version, license: 'Apache-2.0', publishConfig: { access: 'public' } }))
    if (changelog !== undefined) put('packages/a/CHANGELOG.md', changelog)
  }

  it('passes when every published package carries the train version and its changelog has the section', () => {
    pkg('0.4.0', '# Changelog\n\n## 0.4.0 (1 December 2026)\n')
    put('packages/b/package.json', JSON.stringify({ name: '@x/b', version: '0.4.0', license: 'Apache-2.0', publishConfig: { access: 'public' } }))
    expect(trainProblems([{ folder: 'packages/a', manifest: { name: '@x/a', version: '0.4.0', publishConfig: {} } }, { folder: 'packages/b', manifest: { name: '@x/b', version: '0.4.0', publishConfig: {} } }], '0.4.0', dir)).toEqual([])
  })

  it('fails a published package at another version, and a changelog without the section', () => {
    pkg('0.3.9', '# Changelog\n\n## 0.3.9\n')
    expect(trainProblems([{ folder: 'packages/a', manifest: { name: '@x/a', version: '0.3.9', publishConfig: {} } }], '0.4.0', dir)).toEqual([
      '@x/a is 0.3.9; the train is 0.4.0, and every published package moves with SHADE (decision 0012 point 7)',
      '@x/a: its CHANGELOG.md has no section "## 0.4.0"'
    ])
  })
})

describe('the changelog gate', () => {
  const ready = '# Changelog\n\n## 0.2.0 (1 December 2026)\n\n### Security\n\n- Better Auth\'s advisories checked on 30 November 2026 against 1.6.0: none touches SHADE.\n\n## 0.1.0 (1 November 2026)\n'

  it('passes a dated section that records the check of Better Auth\'s advisories', () => {
    expect(changelogProblems('0.2.0', ready)).toEqual([])
  })

  it('fails a missing section, one still not released, and one without the advisory check', () => {
    expect(changelogProblems('0.3.0', ready)).toEqual(['the changelog has no section "## 0.3.0"'])
    expect(changelogProblems('0.2', ready)).toEqual(['the changelog has no section "## 0.2"'])
    const draft = '## 0.1.0 (not released yet)\n\n### Added\n\n- Things.\n\n## 0.0.9\n\nBetter Auth checked.\n'
    expect(changelogProblems('0.1.0', draft)).toEqual([
      'the changelog\'s section "## 0.1.0 (not released yet)" still says it is not released: give it the release day',
      expect.stringMatching(/does not record the check of Better Auth's advisories/)
    ])
  })
})

describe('the experimental gate', () => {
  const contract = {
    entries: {
      'manifest': { provides: { experimental: true as const }, collections: {}, oauth: { experimental: true as const }, gone: { experimental: true as const, removed: '0.2.0' } },
      'admin host components': { StatCard: { experimental: true as const }, Button: {} }
    }
  }
  const page = (rows: string) => `# Experimental parts\n\n## Manifest parts\n\n| Part | What |\n|---|---|\n${rows}\n## Core's services\n\n| \`collections\` | named elsewhere |\n`

  it('passes a page that names every experimental manifest part and admin component', () => {
    expect(experimentalProblems(contract, page('| `provides`, `callModule` | calls |\n| `oauth` | OAuth |\n| Statistics: `StatCard` | cards |\n'))).toEqual([])
  })

  it('fails a part missing from the page, and a manifest row for a stable or removed part', () => {
    expect(experimentalProblems(contract, page('| `provides` | calls |\n| `collections` | stable |\n| `gone` | removed |\n'))).toEqual([
      'the manifest part `oauth` is experimental in contract.json but not on the experimental parts page',
      'the admin component `StatCard` is experimental in contract.json but not on the experimental parts page',
      'the manifest part `collections` is listed as experimental, but contract.json has it stable',
      'the manifest part `gone` is listed as experimental, but contract.json has it removed in 0.2.0'
    ])
  })
})

describe('the advisory list gate', () => {
  it('reads the shipped list\'s date', () => {
    expect(advisoryListDate(read('shade/modules/packages/packages/server/advisories.ts'))).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(advisoryListDate('export const SHIPPED_ADVISORIES = { advisories: [] }')).toBeNull()
  })

  it('passes a list up to 14 days old and fails an older one or one without a date', () => {
    expect(advisoryListProblems('2026-11-12', '2026-11-26')).toEqual([])
    expect(advisoryListProblems('2026-11-11', '2026-11-26')[0]).toMatch(/is from 2026-11-11, 15 days ago/)
    expect(advisoryListProblems(null, '2026-11-26')[0]).toMatch(/has no asOf date/)
  })
})

describe('the licences gate', () => {
  it('allows permissive licences, and an expression when one choice (OR) or every part (AND) is allowed', () => {
    for (const licence of ['MIT', '(MIT OR WTFPL)', '(BSD-3-Clause OR GPL-2.0)', 'MIT AND ISC', 'MPL-2.0']) expect(licenceAllowed(licence), licence).toBe(true)
    for (const licence of ['GPL-3.0', 'Apache-2.0 AND LGPL-3.0-or-later', 'Unknown', '', 'SEE LICENSE IN LICENSE']) expect(licenceAllowed(licence), licence).toBe(false)
  })

  it('lists every package once per version and fails a licence neither allowed nor reviewed for that licence', () => {
    const listed = {
      'MIT': [{ name: 'b', versions: ['1.0.0', '2.0.0'] }],
      'Unknown': [{ name: 'a', versions: ['0.1.0'] }, { name: 'c', versions: ['3.0.0'] }],
      'GPL-3.0': [{ name: 'd', versions: ['1.0.0'] }]
    }
    const { rows, failing } = judgeLicences(listed, { c: { licence: 'Unknown', reason: 'MIT in its repository, no licence field' }, d: { licence: 'MIT', reason: 'was MIT' } })
    expect(rows.map(row => `${row.name}@${row.version}`)).toEqual(['a@0.1.0', 'b@1.0.0', 'b@2.0.0', 'c@3.0.0', 'd@1.0.0'])
    expect(failing.map(row => row.name)).toEqual(['a', 'd'])
  })
})

describe('running the gates', () => {
  const gate = (name: string, status: 'passed' | 'failed' | 'not run', lines: string[] = []) => ({ name, checks: `checks ${name}`, needs: [], run: () => ({ status, lines }) })
  const ctx = { repo: '.', version: '0.1.0', docs: null, out: '.', today: '2026-11-26' }
  const quiet = () => {}

  it('runs every gate, also after one fails, and names each that held the release', () => {
    const gates = [gate('one', 'failed', ['broken']), gate('two', 'passed'), gate('three', 'not run', ['no docker']), { ...gate('four', 'passed'), run: () => {
      throw new Error('boom')
    } }]
    const results = runGates(chooseGates(undefined, undefined, gates), ctx, quiet)
    expect(results.map(result => result.status)).toEqual(['failed', 'passed', 'not run', 'not run'])
    const { text, ok } = report(results, '0.1.0')
    expect(ok).toBe(false)
    expect(text).toMatch(/failed +one +checks one\n +- broken/)
    expect(text).toMatch(/- boom/)
    expect(text).toMatch(/Not ready to release: one, three, four did not pass\./)
  })

  it('passes when every gate that ran passed, and says which were skipped', () => {
    const gates = [gate('one', 'failed'), gate('two', 'passed')]
    const results = runGates(chooseGates(undefined, 'one', gates), ctx, quiet)
    expect(results.map(result => result.status)).toEqual(['skipped', 'passed'])
    expect(report(results, '0.1.0')).toEqual({ ok: true, text: expect.stringMatching(/Every gate that ran passed \(skipped here: one\)\./) })
    expect(runGates(chooseGates('one', undefined, gates), ctx, quiet).map(result => result.status)).toEqual(['failed', 'skipped'])
  })

  it('reports an advisory gate that did not pass as a warning, with its reasons, and still lets the release go', () => {
    const gates = [{ ...gate('one', 'failed', ['broken']), run: () => advisory({ status: 'failed', lines: ['broken'] }) }, gate('two', 'passed')]
    const results = runGates(chooseGates(undefined, undefined, gates), ctx, quiet)
    expect(results.map(result => result.status)).toEqual(['warning', 'passed'])
    const { text, ok } = report(results, '0.1.0')
    expect(ok).toBe(true)
    expect(text).toMatch(/warning +one +checks one\n +- broken\n +- not a release gate/)
  })

  it('refuses a gate name it does not know', () => {
    expect(() => chooseGates('imgae', undefined)).toThrow(/No gate imgae: the gates are version, train, dist-tag, changelog/)
  })

  it('has the gates of decisions 0018 and 0005, each once', () => {
    const names = GATES.map(each => each.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of ['train', 'dist-tag', 'better-auth', 'image', 'tests', 'smoke', 'packages', 'secrets', 'audit', 'osv', 'semgrep', 'hadolint']) expect(names).toContain(name)
  })
})

describe('the gate of the native install (decision 0005 point 8)', () => {
  it('runs nix flake check where Nix is, and says it skipped it where Nix is not', () => {
    const calls: string[][] = []
    const spawn = (status: number | null, error?: Error) => (command: string, args: string[]) => {
      calls.push([command, ...args])
      return { status, error }
    }
    expect(nixCheck('.', spawn(null, new Error('spawnSync nix ENOENT')))).toEqual({ status: 'skipped', lines: [expect.stringMatching(/^no Nix here/)] })
    expect(nixCheck('.', spawn(0))).toEqual({ status: 'passed', lines: [] })
    expect(calls.at(-1)).toEqual(['nix', '--extra-experimental-features', 'nix-command flakes', 'flake', 'check', '-L'])
    expect(nixCheck('.', spawn(1)).status).toBe('failed')
  })

  it('is advisory while the native install is experimental: not passing is a warning, the rest stays as it is', () => {
    expect(GATES.find(each => each.name === 'nix')).toMatchObject({ needs: ['nix'] })
    expect(advisory({ status: 'failed', lines: ['broken'] })).toEqual({ status: 'warning', lines: ['broken', expect.stringMatching(/^not a release gate/)] })
    expect(advisory({ status: 'not run', lines: [] }).status).toBe('warning')
    expect(advisory({ status: 'passed', lines: [] })).toEqual({ status: 'passed', lines: [] })
    expect(advisory({ status: 'skipped', lines: ['no Nix here'] })).toEqual({ status: 'skipped', lines: ['no Nix here'] })
  })
})

describe('the release workflow', () => {
  const workflow = read('.github/workflows/release.yml')
  /** A job's text: the block under its two-space key. */
  const job = (name: string) => {
    const start = workflow.search(new RegExp(`^  ${name}:\\s*$`, 'm'))
    if (start < 0) throw new Error(`No job ${name} in release.yml`)
    const rest = workflow.slice(start + 1)
    const end = rest.search(/^ {2}[a-z][\w-]*:\s*$/m)
    return end < 0 ? rest : rest.slice(0, end)
  }

  it('publishes the packages only after the gates passed', () => {
    expect(job('gates')).toMatch(/pnpm release:gates --tag/)
    expect(job('packages')).toMatch(/needs: \[full, gates\]/)
  })

  it('pushes the image only after its own gates passed on that image', () => {
    const image = job('image')
    expect(image).toMatch(/needs: \[full, gates\]/)
    const gates = image.indexOf('release-gates.mjs --only image,sbom,smoke')
    expect(gates).toBeGreaterThan(0)
    expect(gates).toBeLessThan(image.indexOf('docker push'))
  })
})
