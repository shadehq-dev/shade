import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { compareVersions, covering, DECISION, inRange, installedPackages, namedIn } from '../../scripts/better-auth-advisories.mjs'

/*
 * The release check of Better Auth's advisories (decision 0006; `pnpm advisories:better-auth`). It needs
 * GitHub, so only its logic is tested here: which advisories cover the pinned version, and which of those decision
 * 0006 has reviewed.
 */

describe('the Better Auth advisory check', () => {
  it('orders versions as semver does, prereleases before their release', () => {
    expect(compareVersions('1.7.6', '1.7.7')).toBe(-1)
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1)
    expect(compareVersions('1.7.0-beta.4', '1.7.0')).toBe(-1)
    expect(compareVersions('1.7.0-beta.10', '1.7.0-beta.4')).toBe(1)
    expect(compareVersions('1.7.0-rc.3', '1.7.0-beta.10')).toBe(1)
    expect(compareVersions('1.7.6', 'v1.7.6')).toBe(0)
  })

  it('reads GitHub’s vulnerable ranges', () => {
    expect(inRange('1.7.6', '< 1.7.7')).toBe(true)
    expect(inRange('1.7.6', '< 1.4.17')).toBe(false)
    expect(inRange('1.7.6', '>= 1.4.0, < 1.6.11')).toBe(false)
    expect(inRange('1.5.0', '>= 1.4.0, < 1.6.11')).toBe(true)
    expect(inRange('1.7.6', '<= 1.7.6')).toBe(true)
    expect(inRange('1.7.6', '= 1.7.5 || >= 1.7.6, < 1.7.8')).toBe(true)
    expect(inRange('1.7.0-beta.3', '< 1.7.0-beta.4')).toBe(true)
    // Unreadable or missing: looked at, never skipped.
    expect(inRange('1.7.6', 'whatever')).toBe(true)
    expect(inRange('1.7.6', null)).toBe(true)
  })

  it('keeps the advisories that cover a pinned package, from both lists, once each', () => {
    const installed = installedPackages([
      'packages:',
      '',
      '  \'@better-auth/drizzle-adapter@1.7.6\':',
      '    resolution: {integrity: sha512-x}',
      '  \'@better-auth/passkey@1.7.6\':',
      '  \'@better-auth/utils@0.4.2\':',
      '  \'@better-auth/utils@0.5.0\':',
      '  better-auth@1.7.6:',
      '  better-call@1.7.6:',
      'snapshots:',
      '  better-auth@1.7.6(drizzle-orm@0.45.3):'
    ].join('\n'))
    expect(installed).toEqual({ '@better-auth/drizzle-adapter': ['1.7.6'], '@better-auth/passkey': ['1.7.6'], '@better-auth/utils': ['0.4.2', '0.5.0'], 'better-auth': ['1.7.6'] })
    const advisory = (id: string, name: string, range: string, extra: Record<string, unknown> = {}) =>
      ({ ghsa_id: id, summary: id, severity: 'low', published_at: '2026-09-30T00:00:00Z', vulnerabilities: [{ package: { ecosystem: 'npm', name }, vulnerable_version_range: range }], ...extra })
    const found = covering([
      advisory('GHSA-44jh-23m7-hpcf', 'better-auth', '< 1.7.7'),
      // The same advisory from the other list.
      advisory('GHSA-44jh-23m7-hpcf', 'better-auth', '>= 1.0.0, < 1.7.7'),
      advisory('GHSA-p6v2-xcpg-h6xw', 'better-auth', '< 1.4.17'),
      advisory('GHSA-9999-9999-9999', '@better-auth/sso', '< 2.0.0'),
      advisory('GHSA-2222-2222-2222', '@better-auth/passkey', '<= 1.7.6'),
      advisory('GHSA-4444-4444-4444', '@better-auth/utils', '< 0.5.0'),
      advisory('GHSA-5555-5555-5555', '@better-auth/drizzle-adapter', '< 1.7.7'),
      advisory('GHSA-3333-3333-3333', 'better-auth', '< 1.8.0', { withdrawn_at: '2026-10-01T00:00:00Z' })
    ], installed)
    expect(found.map(entry => [entry.id, entry.packages])).toEqual([
      ['GHSA-2222-2222-2222', ['@better-auth/passkey@1.7.6']],
      ['GHSA-4444-4444-4444', ['@better-auth/utils@0.4.2']],
      ['GHSA-44jh-23m7-hpcf', ['better-auth@1.7.6']],
      ['GHSA-5555-5555-5555', ['@better-auth/drizzle-adapter@1.7.6']]
    ])
  })

  it('counts an advisory from Better Auth’s repository that names no package as covering better-auth, so it is never skipped', () => {
    const installed = { 'better-auth': ['1.7.6'], '@better-auth/passkey': ['1.7.6'] }
    // As the repository's list gives them: a draft-like advisory without vulnerabilities, or with a package unnamed.
    const repository = (id: string, extra: Record<string, unknown>) => ({
      ghsa_id: id,
      summary: id,
      severity: 'high',
      published_at: '2026-10-01T00:00:00Z',
      html_url: `https://github.com/better-auth/better-auth/security/advisories/${id}`,
      url: `https://api.github.com/repos/better-auth/better-auth/security-advisories/${id}`,
      ...extra
    })
    const found = covering([
      repository('GHSA-6666-6666-6666', {}),
      repository('GHSA-7777-7777-7777', { vulnerabilities: null }),
      repository('GHSA-8888-8888-8888', { vulnerabilities: [] }),
      repository('GHSA-9999-9999-9999', { vulnerabilities: [{ package: { ecosystem: 'npm', name: '' }, vulnerable_version_range: '< 1.8.0' }] }),
      repository('GHSA-cccc-cccc-cccc', { vulnerabilities: [{ package: null, vulnerable_version_range: null }] }),
      // A named package still decides: one SHADE doesn't install is not counted.
      repository('GHSA-ffff-ffff-ffff', { vulnerabilities: [{ package: { ecosystem: 'npm', name: '@better-auth/sso' }, vulnerable_version_range: '< 2.0.0' }] })
    ], installed)
    expect(found.map(entry => [entry.id, entry.packages])).toEqual([
      ['GHSA-6666-6666-6666', ['better-auth@1.7.6']],
      ['GHSA-7777-7777-7777', ['better-auth@1.7.6']],
      ['GHSA-8888-8888-8888', ['better-auth@1.7.6']],
      ['GHSA-9999-9999-9999', ['better-auth@1.7.6']],
      ['GHSA-cccc-cccc-cccc', ['better-auth@1.7.6']]
    ])
    // Not named in 0006, so the check fails on them (UNREVIEWED).
    const named = namedIn(readFileSync(fileURLToPath(new URL(`../../${DECISION}`, import.meta.url)), 'utf8'))
    expect(found.filter(entry => !named.has(entry.id))).toHaveLength(5)
  })

  it('reads the advisories decision 0006 reviewed, including the three that cover 1.7.6', () => {
    const named = namedIn(readFileSync(fileURLToPath(new URL(`../../${DECISION}`, import.meta.url)), 'utf8'))
    for (const id of ['GHSA-44jh-23m7-hpcf', 'GHSA-965c-763c-88jm', 'GHSA-r4xp-prcw-77qf', 'GHSA-xg6x-h9c9-2m83']) expect(named.has(id), id).toBe(true)
    expect(namedIn('no ids here, nor GHSA-abcd-0000-1111')).toEqual(new Set())
  })
})
