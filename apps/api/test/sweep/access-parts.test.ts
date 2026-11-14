import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { accessPart, accessParts } from './access-parts.ts'

describe('the route sweep\'s parts, one per test file (access-parts.ts)', () => {
  it('counts its parts from its test files: access.test.ts is the first, access-<n>.test.ts the n-th', () => {
    expect(accessParts(['access.test.ts', 'access-2.test.ts', 'access-3.test.ts', 'access-sweep.ts', 'secrets.test.ts', 'access-parts.test.ts'])).toBe(3)
    expect(accessPart('access.test.ts')).toBe(0)
    expect(accessPart('access-3.test.ts')).toBe(2)
    expect(() => accessPart('secrets.test.ts')).toThrow('secrets.test.ts is not a part of the route sweep')
  })

  it('refuses a gap, so no part is left out', () => {
    expect(() => accessParts(['access.test.ts', 'access-3.test.ts'])).toThrow('access-2.test.ts is missing')
    expect(() => accessParts(['access-2.test.ts'])).toThrow('access.test.ts is missing')
  })

  it('finds this folder\'s parts', () => {
    expect(accessParts(readdirSync(fileURLToPath(new URL('.', import.meta.url))))).toBeGreaterThan(1)
  })
})
