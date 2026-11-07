import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { testPackage } from '../../scripts/test-package.mjs'

describe('a package\'s own tests (scripts/test-package.mjs)', () => {
  const repo = mkdtempSync(join(tmpdir(), 'shade-test-package-'))
  for (const folder of ['test', 'packages/render/test', 'packages/empty']) mkdirSync(join(repo, folder), { recursive: true })

  it('names a package by its path from the root, the root as .', () => {
    expect(testPackage(join(repo, 'packages', 'render'), repo)).toBe('packages/render')
    expect(testPackage(repo, repo)).toBe('.')
  })

  it('refuses a folder outside the repository, or one without tests', () => {
    expect(() => testPackage(tmpdir(), repo)).toThrow('is not in the repository')
    expect(() => testPackage(join(repo, 'packages', 'empty'), repo)).toThrow('packages/empty has no test/ folder')
  })
})
