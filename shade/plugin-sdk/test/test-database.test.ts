import { afterEach, describe, expect, it, vi } from 'vitest'
import { testWorkers } from '../../../scripts/test-workers.mjs'
import { pluginTestConfig, testDatabase } from '../test-database.ts'

describe('a plugin\'s test database settings', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('pass on the checkout\'s test slot, so its tests make and drop only their own slot\'s templates', () => {
    // The slot the checkout's own tests use (scripts/test-slot.mjs); set here, as a worktree's run would.
    vi.stubEnv('SHADE_TEST_SLOT', '7')
    expect(testDatabase().env.SHADE_TEST_SLOT).toBe('7')
    vi.stubEnv('SHADE_TEST_SLOT', '0')
    expect(testDatabase().env.SHADE_TEST_SLOT).toBe('0')
  })

  it('gives every plugin the same vitest settings: its own module cache, the tests of test/ and the test server', () => {
    vi.stubEnv('SHADE_TEST_SLOT', '7')
    const { test } = pluginTestConfig()
    expect(test).toMatchObject({ fsModuleCachePath: 'node_modules/.vitest-cache', include: ['test/**/*.test.ts'], env: { SHADE_TEST_SLOT: '7' } })
    expect(test.globalSetup).toEqual(testDatabase().globalSetup)
  })

  it('runs test files on about half the cores at once, or SHADE_TEST_WORKERS', () => {
    vi.stubEnv('SHADE_TEST_WORKERS', '')
    expect(pluginTestConfig().test.maxWorkers).toBe(testWorkers({}))
    vi.stubEnv('SHADE_TEST_WORKERS', '3')
    expect(pluginTestConfig().test.maxWorkers).toBe(3)
  })
})
