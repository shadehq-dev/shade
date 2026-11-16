import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readCache } from '../../src/lib/cache.ts'

test('keeps a read for its time, forgets it on a publish, and never keeps a failure', async () => {
  let clock = 0
  let loads = 0
  const cache = readCache(1000, () => clock)
  const load = async () => ++loads
  assert.equal(await cache.read('a', load), 1)
  clock = 999
  assert.equal(await cache.read('a', load), 1)
  clock = 1000
  assert.equal(await cache.read('a', load), 2)
  cache.forget()
  assert.equal(await cache.read('a', load), 3)

  await assert.rejects(cache.read('b', async () => {
    throw new Error('SHADE is away')
  }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(await cache.read('b', load), 4)
})
