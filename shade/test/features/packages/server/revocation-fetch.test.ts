import '../../../../exports/register-modules.ts'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { generateModuleKeys, signModuleFile } from '../../../../features/packages/server/signatures.ts'
import { keyFingerprintFull, packageHash } from '../../../../kernel/modules/signing.ts'
import { revocationFetchSchedule, REVOCATION_FETCH_INTERVAL_MS } from '../../../../features/packages/server/revocation-fetch.ts'
import { storedRevocationState } from '../../../../features/packages/server/revocations.ts'
import { REVOCATIONS_PATH } from '../../../../features/packages/shared/flavour.ts'
import { testActor, testContext } from '../../../testing/context.ts'

/*
 * The daily revocation fetch (batch RS6e): when the instance uses the catalogue, the worker's schedule fetches the
 * signed `revocations.json` from the address (through the outbound guard's seam) or the mirror folder, once a day,
 * and applies it — a newer list is applied, an older one refused, a failed fetch changes nothing and is logged. With
 * no catalogue configured the schedule is not registered at all.
 */

const main = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]
const listFile = (sequence: number, packages: string[] = []) =>
  signModuleFile({ kind: 'revocations', sequence, date: '2026-12-17', keys: [], packages }, main.privateKeyPem, 'main')

/** A mirror folder holding only the signed revocation list. */
async function mirrorWith(revocations: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-revocation-fetch-'))
  await writeFile(join(dir, REVOCATIONS_PATH), JSON.stringify(revocations))
  return dir
}

/** A fake address server behind the outbound guard's `send` seam, answering only the revocation list. */
function fakeServer(files: Record<string, unknown>) {
  const calls: string[] = []
  const seams = {
    resolve: async () => ['93.184.216.34'],
    send: async (url: URL) => {
      calls.push(url.pathname + url.search)
      const body = files[url.pathname]
      return new Response(body === undefined ? 'not found' : JSON.stringify(body), { status: body === undefined ? 404 : 200 })
    }
  }
  return { calls, seams }
}

describe('the daily revocation fetch (batch RS6e)', () => {
  let test: TestDatabase
  const ctx = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), releaseKeys })

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  afterEach(async () => {
    await test.owner.delete(tables.moduleRevocations)
  })

  it('is not registered without a catalogue, and runs once a day with one', () => {
    expect(revocationFetchSchedule({ catalogue: null })).toEqual([])
    expect(revocationFetchSchedule({ catalogue: '' })).toEqual([])
    const [schedule] = revocationFetchSchedule({ catalogue: 'https://catalogue.example.test' })
    expect(schedule).toMatchObject({ name: 'packages.revocation-fetch', feature: 'packages', intervalMs: REVOCATION_FETCH_INTERVAL_MS })
  })

  it('applies a newer list from the mirror folder, and refuses an older one afterwards', async () => {
    const dir = await mirrorWith(listFile(2, ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa']))
    try {
      const [schedule] = revocationFetchSchedule({ catalogue: dir })
      await schedule!.run(ctx(), new AbortController().signal)
      let state = await storedRevocationState(test)
      expect(state.sequence).toBe(2)
      expect([...state.packages]).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'])
      // An older list is refused by the adds-only rule and changes nothing.
      await writeFile(join(dir, REVOCATIONS_PATH), JSON.stringify(listFile(1)))
      await schedule!.run(ctx(), new AbortController().signal)
      state = await storedRevocationState(test)
      expect(state.sequence).toBe(2)
      expect([...state.packages]).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fetches the fixed path from the address, and a failed fetch changes nothing', async () => {
    const { calls, seams } = fakeServer({ '/revocations.json': listFile(3, ['bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']) })
    const [schedule] = revocationFetchSchedule({ catalogue: 'https://catalogue.example.test' }, { seams })
    await schedule!.run(ctx(), new AbortController().signal)
    expect(calls).toEqual(['/revocations.json'])
    expect((await storedRevocationState(test)).sequence).toBe(3)
    // The host is down: the fetch fails, nothing changes, and the run does not throw.
    const down = fakeServer({})
    const [downSchedule] = revocationFetchSchedule({ catalogue: 'https://catalogue.example.test' }, { seams: down.seams })
    await downSchedule!.run(ctx(), new AbortController().signal)
    expect(down.calls).toEqual(['/revocations.json'])
    expect((await storedRevocationState(test)).sequence).toBe(3)
    // A forged list (no release key signed it) is refused the same way.
    const forged = fakeServer({ '/revocations.json': { kind: 'revocations', sequence: 9, date: '2026-12-17', keys: [], packages: [] } })
    const [forgedSchedule] = revocationFetchSchedule({ catalogue: 'https://catalogue.example.test' }, { seams: forged.seams })
    await forgedSchedule!.run(ctx(), new AbortController().signal)
    expect((await storedRevocationState(test)).sequence).toBe(3)
  })
})
