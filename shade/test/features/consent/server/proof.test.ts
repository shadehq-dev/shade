import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { configurationHash, eraseConsentReceipts, findConsentReceipts, listConsentConfigurations, RECEIPT_DAYS, recordConsentConfiguration, storeConsentReceipt } from '../../../../features/consent/server/proof.ts'
import { eraseAccountData } from '../../../../features/privacy/server/privacy.ts'
import { retentionTargets } from '../../../../features/retention/server/retention.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Proof of consent (decision 0018 point 6, batch B3d): the banner's configuration log and the receipts of choices that
 * need proof, without an IP address or user agent.
 */

const video = { key: 'videos.player', version: '0123456789abcdef', label: { nl: 'Video', en: 'Video' }, needsProof: false }
const maps = { key: 'maps.embed', version: 'fedcba9876543210', label: { nl: 'Kaart', en: 'Map' }, needsProof: true }

describe('proof of consent', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.consentReceipts)
    await test.db.delete(tables.consentConfigurations)
    await test.db.delete(tables.auditLog)
  })

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'Admin' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  it('logs each distinct configuration once, live until the next one, and none without categories', async () => {
    const first = await recordConsentConfiguration(test.db, [video, maps])
    expect(await recordConsentConfiguration(test.db, [video, maps])).toBe(first)
    const second = await recordConsentConfiguration(test.db, [maps])
    expect(second).not.toBe(first)
    expect(await recordConsentConfiguration(test.db, [])).toBeNull()
    // The same set again is a new row: a configuration is live in one stretch.
    const again = await recordConsentConfiguration(test.db, [video, maps])
    expect(again).not.toBe(first)
    const log = await listConsentConfigurations(ctx())
    expect(log.map(row => row.id)).toEqual([again, second, first])
    expect(log.map(row => row.liveTo === null)).toEqual([true, false, false])
    // Bounded (mess review 4e): the newest only.
    expect((await listConsentConfigurations(ctx(), 2)).map(row => row.id)).toEqual([again, second])
    expect(log[0]).toMatchObject({ categories: [video, maps], shadeVersion: expect.any(String) })
    expect((await test.db.select().from(tables.consentConfigurations).where(eq(tables.consentConfigurations.id, again!)))[0]?.hash).toBe(configurationHash([video, maps]))
    await expect(listConsentConfigurations(ctx('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('logs one configuration when two readers see a new one at once', async () => {
    const ids = await Promise.all([recordConsentConfiguration(test.db, [maps]), recordConsentConfiguration(test.db, [maps])])
    expect(ids[0]).toBe(ids[1])
    expect(await test.db.select().from(tables.consentConfigurations)).toHaveLength(1)
  })

  it('keeps a receipt only for a choice answering the configuration\'s categories at their versions, where one needs proof', async () => {
    const configuration = (await recordConsentConfiguration(test.db, [video, maps]))!
    const receiptId = randomUUID()
    const choices = [{ key: 'videos.player', version: video.version, granted: false }, { key: 'maps.embed', version: maps.version, granted: true }]
    await storeConsentReceipt(test.db, { receiptId, configuration, choices }, null)
    const [row] = await test.db.select().from(tables.consentReceipts)
    expect(row).toMatchObject({ receiptId, configurationId: configuration, choices, accountId: null })
    // Nothing else is kept: these are its columns.
    expect(Object.keys(row!).sort()).toEqual(['accountId', 'choices', 'configurationId', 'createdAt', 'id', 'receiptId'])

    for (const bad of [
      { receiptId, configuration, choices: choices.slice(0, 1) },
      { receiptId, configuration, choices: [{ ...choices[0]!, version: 'ffffffffffffffff' }, choices[1]] },
      { receiptId, configuration, choices: [...choices, { key: 'other.thing', version: video.version, granted: true }] },
      { receiptId, configuration: randomUUID(), choices },
      { receiptId: 'not-a-uuid', configuration, choices },
      { receiptId, configuration, choices, address: '1.2.3.4' }
    ]) await expect(storeConsentReceipt(test.db, bad, null), JSON.stringify(bad)).rejects.toMatchObject({ code: 'VALIDATION' })
    // A banner where nothing needs proof keeps no receipt.
    const plain = (await recordConsentConfiguration(test.db, [video]))!
    await expect(storeConsentReceipt(test.db, { receiptId, configuration: plain, choices: [choices[0]] }, null)).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('finds and erases a visitor\'s receipts by the id their banner showed them, admins only, audited without the id', async () => {
    const configuration = (await recordConsentConfiguration(test.db, [maps]))!
    const mine = randomUUID()
    const theirs = randomUUID()
    for (const [receiptId, granted] of [[mine, true], [mine, false], [theirs, true]] as const) {
      await storeConsentReceipt(test.db, { receiptId, configuration, choices: [{ key: 'maps.embed', version: maps.version, granted }] }, null)
    }
    expect((await findConsentReceipts(ctx(), mine)).map(receipt => receipt.choices[0]?.granted)).toEqual([true, false])
    await expect(findConsentReceipts(ctx('editor'), mine)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(findConsentReceipts(ctx(), 'nope')).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await eraseConsentReceipts(ctx(), mine)).toBe(2)
    expect(await findConsentReceipts(ctx(), mine)).toEqual([])
    expect(await findConsentReceipts(ctx(), theirs)).toHaveLength(1)
    await expect(eraseConsentReceipts(ctx(), mine)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const [entry] = (await listAudit(ctx(), { action: 'privacy.erase' })).items
    expect(entry).toMatchObject({ targetType: 'consent-receipt' })
    expect(JSON.stringify(entry)).not.toContain(mine)
  })

  it('keeps a signed-in user\'s receipts as their account\'s data, erased with it', async () => {
    const configuration = (await recordConsentConfiguration(test.db, [maps]))!
    const [user] = await test.db.insert(tables.accounts).values({ email: 'ann@example.org', name: 'Ann' }).returning({ id: tables.accounts.id })
    await storeConsentReceipt(test.db, { receiptId: randomUUID(), configuration, choices: [{ key: 'maps.embed', version: maps.version, granted: true }] }, user!.id)
    await storeConsentReceipt(test.db, { receiptId: randomUUID(), configuration, choices: [{ key: 'maps.embed', version: maps.version, granted: true }] }, null)
    expect(await eraseAccountData(test.db, [user!.id])).toMatchObject({ 'consent-receipts': 1 })
    expect(await test.db.select().from(tables.consentReceipts)).toHaveLength(1)
    await test.db.delete(tables.accounts)
  })

  it('keeps receipts 3 years, a period nobody changes', () => {
    expect(retentionTargets().find(target => target.key === 'consent-receipts')).toMatchObject({ defaultDays: RECEIPT_DAYS, minDays: RECEIPT_DAYS, fixed: true })
    expect(RECEIPT_DAYS).toBe(1095)
  })
})
