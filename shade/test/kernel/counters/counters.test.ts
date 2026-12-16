import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { bumpCounter, counterKindNames, readCounter, reconcileCounters, registerCounterKind, sumOfKind } from '../../../kernel/counters/index.ts'
import { counters } from '../../../kernel/counters/counters.sql.ts'
import { registeredDataMigration } from '../../../kernel/upgrades/data-migrations.ts'

// Integration tests against Postgres (kernel/db/testing.ts).

/*
 * The counters (RS5h, amending decision 0004 point 15.6): one row per owner and kind, kept in the write's own
 * transaction with one upsert, read as a point read by the checks, and reconciled with a count once a day — a drift
 * repaired and reported. The `core:counters` data migration fills them once from the same recounts.
 */

describe('counters (RS5h)', () => {
  let test: TestDatabase

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('keeps a counter with one upsert: bump, read, sum; a missing counter reads as zero', async () => {
    expect(await readCounter(test.db, 'pages', 'entries')).toBe(0)
    await bumpCounter(test.db, 'pages', 'entries', 3)
    await bumpCounter(test.db, 'pages', 'entries', -1)
    await bumpCounter(test.db, 'posts', 'entries', 2)
    await bumpCounter(test.db, 'pages', 'entries', 0) // no write for a no-change
    expect(await readCounter(test.db, 'pages', 'entries')).toBe(2)
    expect(await readCounter(test.db, 'posts', 'entries')).toBe(2)
    expect(await sumOfKind(test.db, 'entries')).toBe(4)
    expect(await sumOfKind(test.db, 'kv-keys')).toBe(0)
  })

  it('rolls the counter back with its write', async () => {
    await expect(test.db.transaction(async (tx) => {
      await bumpCounter(tx, 'pages', 'entries', 1)
      throw new Error('the write failed')
    })).rejects.toThrow('the write failed')
    expect(await readCounter(test.db, 'pages', 'entries')).toBe(0)
  })

  it('reconciles a drift: recounts every kind, repairs the counters, reports what drifted', async () => {
    registerCounterKind('test-thing', async () => [{ owner: 'a', value: 5 }, { owner: 'b', value: 0 }])
    expect(counterKindNames()).toContain('test-thing')
    // Stored: `a` drifted (4, not 5), `c`'s owner is gone (an uninstalled plugin).
    await test.owner.insert(counters).values([
      { owner: 'a', kind: 'test-thing', value: 4 },
      { owner: 'c', kind: 'test-thing', value: 9 }
    ])
    const drifts = await reconcileCounters(test)
    // The other registered kinds (the Usage limits') were filled from their recounts: a missing counter is a drift too.
    expect(drifts.filter(drift => drift.kind === 'test-thing')).toEqual([
      { kind: 'test-thing', owner: 'c', was: 9, now: 0 },
      { kind: 'test-thing', owner: 'a', was: 4, now: 5 },
      { kind: 'test-thing', owner: 'b', was: null, now: 0 }
    ])
    expect(drifts.some(drift => drift.kind === 'storage' && drift.owner === 'usage' && drift.was === null && drift.now === 0)).toBe(true)
    expect(await readCounter(test.db, 'a', 'test-thing')).toBe(5)
    expect(await readCounter(test.db, 'b', 'test-thing')).toBe(0)
    expect(await readCounter(test.db, 'c', 'test-thing')).toBe(0)
    // Reconciled: no drift, nothing reported.
    expect(await reconcileCounters(test)).toEqual([])
  })

  it('fills the counters once as the core:counters data migration', () => {
    expect(registeredDataMigration('core:counters')?.task.version).toBe(1)
  })
})
