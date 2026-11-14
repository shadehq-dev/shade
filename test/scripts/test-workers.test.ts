import { describe, expect, it } from 'vitest'
import { testWorkers } from '../../scripts/test-workers.mjs'

describe('how many test files run at once (scripts/test-workers.mjs)', () => {
  it('uses about half the cores, leaving room for Docker and a second session', () => {
    expect(testWorkers({}, 16)).toBe(8)
    expect(testWorkers({}, 5)).toBe(2)
    expect(testWorkers({}, 1)).toBe(1)
  })

  it('takes SHADE_TEST_WORKERS instead, a whole number from 1', () => {
    expect(testWorkers({ SHADE_TEST_WORKERS: '3' }, 16)).toBe(3)
    expect(testWorkers({ SHADE_TEST_WORKERS: '' }, 16)).toBe(8)
    for (const value of ['0', '-1', '2.5', 'half']) {
      expect(() => testWorkers({ SHADE_TEST_WORKERS: value }, 16), value).toThrow(`SHADE_TEST_WORKERS must be a whole number from 1, not "${value}"`)
    }
  })
})
