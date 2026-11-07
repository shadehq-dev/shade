import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { commandsOf, E2E_SPECS, FRAMEWORKS, lineOf, matrix, minimumReleaseAge, nextMajorVersion, olderMajorVersions, type RegistryDocument } from '../../scripts/framework-matrix.mjs'

/*
 * The framework matrix (decision 0009 point 7; `pnpm test:frameworks`): which version a line installs and what it runs.
 * Installing another framework version is for CI only; here the registry is a document given to it.
 */

const now = new Date('2026-11-07T12:00:00Z')
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()
const document = (versions: Record<string, { days: number, deprecated?: string }>): RegistryDocument => ({
  versions: Object.fromEntries(Object.entries(versions).map(([version, { deprecated }]) => [version, deprecated ? { deprecated } : {}])),
  time: Object.fromEntries(Object.entries(versions).map(([version, { days }]) => [version, daysAgo(days)]))
})
const WEEK = 10_080

describe('the next major of a framework', () => {
  it('takes the newest pre-release of the next major while it has no release, and only one a week old', () => {
    const doc = document({ '16.4.1': { days: 40 }, '17.0.0-canary.2': { days: 30 }, '17.0.0-canary.12': { days: 9 }, '17.0.0-canary.13': { days: 2 }, '18.0.0-canary.1': { days: 20 } })
    expect(nextMajorVersion(doc, '16.4.1', now, WEEK)).toBe('17.0.0-canary.12')
    expect(nextMajorVersion(doc, '16.4.1', now, 0)).toBe('17.0.0-canary.13')
  })

  it('takes the newest release of the next major once there is one, never a deprecated version', () => {
    const doc = document({ '5.0.0': { days: 60 }, '5.1.0': { days: 20, deprecated: 'broken' }, '5.0.2': { days: 30 }, '5.2.0-beta.1': { days: 10 } })
    expect(nextMajorVersion(doc, '4.6.3', now, WEEK)).toBe('5.0.2')
  })

  it('finds none when the framework has no next major yet', () => {
    expect(nextMajorVersion(document({ '5.57.3': { days: 10 }, '5.0.0-next.272': { days: 900 } }), '5.57.3', now, WEEK)).toBeNull()
    expect(nextMajorVersion({}, '5.57.3', now, WEEK)).toBeNull()
  })

  it('reads the minimum release age pnpm keeps to, so it never picks what pnpm refuses', () => {
    const repo = mkdtempSync(join(tmpdir(), 'shade-matrix-'))
    writeFileSync(join(repo, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n\nminimumReleaseAge: 10080\n')
    expect(minimumReleaseAge(repo)).toBe(WEEK)
    expect(minimumReleaseAge(fileURLToPath(new URL('../..', import.meta.url)))).toBe(WEEK)
  })
})

describe('a line of the matrix', () => {
  it('is current, next or an exact version, never anything else (it goes to pnpm)', () => {
    expect(lineOf()).toBe('current')
    expect(lineOf('next')).toBe('next')
    expect(lineOf('17.0.0-canary.3')).toBe('17.0.0-canary.3')
    for (const bad of ['latest', '17', '^17.0.0', '17.0.0 && rm -rf /', '--e2e']) expect(() => lineOf(bad)).toThrow('is no line')
  })

  it('installs the framework\'s packages into the adapter at one version, then runs its typecheck, its tests and the render bundles\' browser tests', () => {
    expect(commandsOf('nuxt', '5.0.0', { e2e: true })).toEqual([
      ['--filter', '@shadestack/nuxt', 'add', '--save-dev', 'nuxt@5.0.0', '@nuxt/kit@5.0.0'],
      ['--filter', '@shadestack/nuxt', 'typecheck'],
      ['--filter', '@shadestack/nuxt', 'test'],
      ['--filter', '@shadestack/e2e', 'e2e', ...E2E_SPECS]
    ])
    expect(commandsOf('next', null)).toEqual([['--filter', '@shadestack/next', 'typecheck'], ['--filter', '@shadestack/next', 'test']])
  })

  it('tests each older major the peer range still promises, at its newest release a week old', () => {
    const next = document({ '14.2.0': { days: 300 }, '15.4.0': { days: 60 }, '15.5.0': { days: 3 }, '15.5.1-canary.1': { days: 20 }, '16.4.1': { days: 30 } })
    expect(olderMajorVersions(next, '^15.0.0 || ^16.0.0', '16.4.1', now, WEEK)).toEqual(['15.4.0'])
    expect(olderMajorVersions(next, '^16.0.0', '16.4.1', now, WEEK)).toEqual([])
    expect(olderMajorVersions(next, '^13.0.0 || ^16.0.0', '16.4.1', now, WEEK)).toEqual([])
  })

  it('lists every adapter\'s current line, a next line only where the framework has a next major, and the older majors its range promises', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'shade-matrix-'))
    writeFileSync(join(repo, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 10080\n')
    const installed = { next: '16.4.1', nuxt: '4.6.3', svelte: '5.57.3' }
    for (const { folder, packages } of Object.values(FRAMEWORKS)) {
      const name = packages[0]!
      mkdirSync(join(repo, folder, 'node_modules', ...name.split('/')), { recursive: true })
      writeFileSync(join(repo, folder, 'node_modules', ...name.split('/'), 'package.json'), JSON.stringify({ name, version: installed[name as keyof typeof installed] }))
      const own = installed[name as keyof typeof installed].split('.')[0]
      writeFileSync(join(repo, folder, 'package.json'), JSON.stringify({ peerDependencies: { [name]: name === 'next' ? '^15.0.0 || ^16.0.0' : `^${own}.0.0` } }))
    }
    const documents: Record<string, RegistryDocument> = { next: document({ '15.5.4': { days: 40 }, '17.0.0-rc.1': { days: 10 } }), nuxt: document({ '4.6.4': { days: 10 } }), svelte: document({ '6.0.0-next.1': { days: 1 } }) }
    expect(await matrix({ repo, now, fetchDocument: async name => documents[name]! })).toEqual([
      { framework: 'next', line: 'current' },
      { framework: 'next', line: 'next', version: '17.0.0-rc.1' },
      { framework: 'next', line: '15.5.4', version: '15.5.4' },
      { framework: 'nuxt', line: 'current' },
      { framework: 'sveltekit', line: 'current' }
    ])
  })
})
