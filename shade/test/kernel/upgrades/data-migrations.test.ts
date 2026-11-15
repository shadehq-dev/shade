import { describe, expect, it } from 'vitest'
import { batchVersion, contractAfterShapeProblems, contractProblems, queuesAgain } from '../../../kernel/upgrades/data-migrations.ts'

describe('the data migrations\' version rule (decision 0002 point 6.1)', () => {
  it('runs a task the database has not seen or holds at a lower version, and leaves a higher stored version alone', () => {
    expect(queuesAgain(1, undefined)).toBe(true)
    expect(queuesAgain(2, 1)).toBe(true)
    expect(queuesAgain(2, 2)).toBe(false)
    // An older image beside a newer one.
    expect(queuesAgain(1, 2)).toBe(false)
  })

  it('runs a batch of its own version, skips one of an older, and leaves one of a newer version for later', () => {
    expect(batchVersion(2, 2)).toBe('run')
    expect(batchVersion(3, 2)).toBe('skip')
    expect(batchVersion(1, 2)).toBe('later')
  })
})

describe('contractAfter (decision 0049 point 9.2)', () => {
  const done = (id: string, version: number, state = 'done') => ({ id, version, state })

  it('is met by its migration done at that version or a later one', () => {
    expect(contractProblems('shop', { prices: 2 }, [done('shop:prices', 2)], false)).toEqual([])
    expect(contractProblems('shop', { prices: 2 }, [done('shop:prices', 3)], false)).toEqual([])
    expect(contractProblems('shop', undefined, [], false)).toEqual([])
  })

  it('names a migration at a lower version, not done yet, or that never ran', () => {
    expect(contractProblems('shop', { prices: 2 }, [done('shop:prices', 1)], false)).toEqual([{ name: 'prices', version: 2, problem: 'its data migration prices must be done at version 2 or later first (version 1 is done)' }])
    expect(contractProblems('shop', { prices: 2 }, [done('shop:prices', 2, 'running')], false)[0]?.problem).toContain('(version 2 is running)')
    expect(contractProblems('shop', { prices: 1 }, [done('other:prices', 1)], false)[0]?.problem).toContain('(it never ran)')
  })

  it('asks nothing of a first install: it has no data of its own yet', () => {
    expect(contractProblems('shop', { prices: 2 }, [], true)).toEqual([])
  })

  it('takes { <short name>: <whole version from 1> } only', () => {
    expect(contractAfterShapeProblems(undefined)).toEqual([])
    expect(contractAfterShapeProblems({ 'prices': 2, 'stock-levels': 1 })).toEqual([])
    expect(contractAfterShapeProblems([])).toEqual(['contractAfter must be { <data migration name>: <version> }'])
    expect(contractAfterShapeProblems({ 'shop:prices': 1 })[0]).toContain('not a data migration\'s short name')
    expect(contractAfterShapeProblems({ prices: 0 })).toEqual(['contractAfter\'s prices must be a whole version from 1'])
    expect(contractAfterShapeProblems({ prices: 1.5 })).toEqual(['contractAfter\'s prices must be a whole version from 1'])
  })
})
