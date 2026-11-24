import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { compareVersions, isRangeWithinMajor, isVersionRange, onlyLaterThan, satisfiesVersion } from '../../../kernel/plugins/compat.ts'

const versionOf = (path: string) => (JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version: string }).version

describe('SHADE_VERSION', () => {
  it('is the version of the shade package and of the plugin SDK, which move together', () => {
    expect(SHADE_VERSION).toBe(versionOf('../../../package.json'))
    expect(SHADE_VERSION).toBe(versionOf('../../../plugin-sdk/package.json'))
  })

  it('is the version of every package SHADE publishes but the framework adapters: they move with it (decision 0009)', () => {
    for (const name of ['client', 'astro', 'render', 'tree', 'expressions', 'styles', 'interactions', 'a11y']) {
      expect(versionOf(`../../../../packages/${name}/package.json`), name).toBe(SHADE_VERSION)
    }
  })

  it('is not the framework adapters\' version: Next.js, Nuxt and SvelteKit have version lines of their own, each supporting SHADE by a range that holds it (decision 0009 point 7)', () => {
    for (const name of ['next', 'nuxt', 'sveltekit']) {
      const manifest = JSON.parse(readFileSync(new URL(`../../../../packages/${name}/package.json`, import.meta.url), 'utf8')) as { versioning?: string, peerDependencies?: Record<string, string> }
      expect(manifest.versioning, name).toBe('own')
      expect(satisfiesVersion(SHADE_VERSION, manifest.peerDependencies?.['@shadestack/client'] ?? ''), name).toBe(true)
    }
  })
})

describe('satisfiesVersion', () => {
  it('reads a caret range as npm does: the left-most non-zero part is fixed', () => {
    expect(satisfiesVersion('1.4.2', '^1.2.0')).toBe(true)
    expect(satisfiesVersion('2.0.0', '^1.2.0')).toBe(false)
    expect(satisfiesVersion('1.1.9', '^1.2.0')).toBe(false)
    // Before 1.0 every minor version may break: ^0.1.0 means 0.1.x only.
    expect(satisfiesVersion('0.1.7', '^0.1.0')).toBe(true)
    expect(satisfiesVersion('0.2.0', '^0.1.0')).toBe(false)
    expect(satisfiesVersion('0.0.3', '^0.0.3')).toBe(true)
    expect(satisfiesVersion('0.0.4', '^0.0.3')).toBe(false)
  })

  it('knows tilde, exact, comparisons, combinations and alternatives', () => {
    expect(satisfiesVersion('1.2.9', '~1.2.0')).toBe(true)
    expect(satisfiesVersion('1.3.0', '~1.2.0')).toBe(false)
    expect(satisfiesVersion('1.2.3', '1.2.3')).toBe(true)
    expect(satisfiesVersion('1.2.4', '1.2.3')).toBe(false)
    expect(satisfiesVersion('1.5.0', '>=1.2.0 <2.0.0')).toBe(true)
    expect(satisfiesVersion('2.0.0', '>=1.2.0 <2.0.0')).toBe(false)
    expect(satisfiesVersion('3.1.0', '^1.0.0 || ^3.0.0')).toBe(true)
    expect(satisfiesVersion('9.9.9', '*')).toBe(true)
  })

  it('compares a pre-release by its version number', () => {
    expect(satisfiesVersion('1.3.0-beta.1', '^1.2.0')).toBe(true)
  })

  it('puts a pre-release before its release, as npm does: a plugin that needs 1.2.0 does not take its beta', () => {
    expect(satisfiesVersion('1.2.0-beta.1', '^1.2.0')).toBe(false)
    expect(satisfiesVersion('1.2.0-beta.1', '>=1.2.0')).toBe(false)
    expect(satisfiesVersion('1.2.0-beta.1', '~1.2.0')).toBe(false)
    expect(satisfiesVersion('2.0.0-beta.1', '^1.2.0')).toBe(false)
    expect(satisfiesVersion('1.2.0-rc.1', '>=1.2.0-beta.2')).toBe(true)
    expect(satisfiesVersion('1.2.0-beta.10', '>1.2.0-beta.2')).toBe(true)
    expect(satisfiesVersion('1.2.0', '>1.2.0-rc.1')).toBe(true)
  })
})

describe('isVersionRange', () => {
  it('accepts the forms above and refuses anything else', () => {
    for (const range of ['^0.1.0', '~1.2.0', '1.2.3', '>=1.0.0 <2.0.0', '^1.0.0 || ^2.0.0', '*']) expect(isVersionRange(range), range).toBe(true)
    for (const range of ['', 'latest', '^1', '1.x', '>= 1.0.0', 'abc']) expect(isVersionRange(range), range).toBe(false)
  })
})

describe('isRangeWithinMajor (requires, decision 0009)', () => {
  it('accepts an exact version, a caret and a tilde range: bounded within one major version', () => {
    for (const range of ['1.2.0', '0.3.1', '1.2.0-beta.1', '^1.2.0', '^0.2.3', '^0.0.3', '^2.0.0-rc.1', '~1.2.0', '~0.2.0']) {
      expect(isRangeWithinMajor(range), range).toBe(true)
    }
  })

  it('keeps each accepted form within its major version, and for 0.x within the minor, as npm does', () => {
    expect(satisfiesVersion('1.2.0', '1.2.0')).toBe(true)
    expect(satisfiesVersion('1.2.1', '1.2.0')).toBe(false)
    expect(satisfiesVersion('1.9.9', '^1.2.0')).toBe(true)
    expect(satisfiesVersion('2.0.0', '^1.2.0')).toBe(false)
    expect(satisfiesVersion('0.2.9', '^0.2.3')).toBe(true)
    expect(satisfiesVersion('0.3.0', '^0.2.3')).toBe(false)
    expect(satisfiesVersion('0.0.4', '^0.0.3')).toBe(false)
    expect(satisfiesVersion('1.2.9', '~1.2.0')).toBe(true)
    expect(satisfiesVersion('1.3.0', '~1.2.0')).toBe(false)
  })

  it('refuses *, x, open ends and ranges across major versions, though isVersionRange reads some of them', () => {
    for (const range of ['*', 'x', '1.x', '1.2.x', '>=1.0.0', '>1.0.0', '<2.0.0', '<=1.9.9', '=1.2.0', '>=1.0.0 <3.0.0', '>=1.0.0 <2.0.0', '1.x || 2.x', '^1.0.0 || ^2.0.0', '^1.0.0 ', ' ^1.0.0', '^1', '1.2', 'latest', '']) {
      expect(isRangeWithinMajor(range), range).toBe(false)
    }
    // The shade range keeps isVersionRange's forms: unchanged.
    for (const range of ['*', '>=1.0.0', '>=1.0.0 <3.0.0', '^1.0.0 || ^2.0.0']) expect(isVersionRange(range), range).toBe(true)
  })
})

describe('compareVersions', () => {
  it('orders versions as npm does, a pre-release before its release, and refuses what is no version', () => {
    expect(['2.0.0', '1.10.0', '2.0.0-rc.1', '1.9.3', '2.0.0-canary.12', '2.0.0-canary.2'].sort(compareVersions))
      .toEqual(['1.9.3', '1.10.0', '2.0.0-canary.2', '2.0.0-canary.12', '2.0.0-rc.1', '2.0.0'])
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0)
    expect(() => compareVersions('1.2', '1.2.3')).toThrow('Not a version: 1.2')
  })
})

describe('onlyLaterThan', () => {
  it('says a range allows only versions after the running one: a package made for a later SHADE, staged (decision 0002 point 6)', () => {
    for (const range of ['^0.2.0', '~0.1.1', '>=0.2.0', '>0.1.0', '0.1.1', '>=0.2.0 <0.3.0', '^0.2.0 || ^1.0.0']) expect(onlyLaterThan(range, '0.1.0'), range).toBe(true)
  })

  it('is false for a range the running version lies in, an earlier one, one with no floor, and one that is no range', () => {
    for (const range of ['^0.1.0', '*', '<0.3.0', '>=0.0.1', '^0.0.9', '^0.2.0 || ^0.1.0', 'soon']) expect(onlyLaterThan(range, '0.1.0'), range).toBe(false)
  })
})
