import { afterEach, describe, expect, it, vi } from 'vitest'
import { testDatabase } from '../test-database.ts'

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
})
