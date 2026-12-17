import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { readAdminKvValue, writeAdminKvValue } from '../../../../../modules/kv/kv/server/admin-values.ts'
import { moduleKvData } from '../../../../../modules/kv/kv/server/kv.sql.ts'

/*
 * An admin's own values for an untrusted module's admin page, kept in the module's kv under `admin:<page>` (decision
 * 0003 point 20.2), saved only over the value the page loaded.
 */
describe('an admin\'s values in a module\'s kv', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(moduleKvData)
  })

  it('reads none until one is written, then the value with when it was written', async () => {
    expect(await readAdminKvValue(test, 'shop', 'admin:settings')).toBeNull()
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hallo' })
    expect(await readAdminKvValue(test, 'shop', 'admin:settings')).toEqual({ value: { greeting: 'Hallo' }, updatedAt: expect.any(Date) })
    // Another module's key of the same name is another value.
    expect(await readAdminKvValue(test, 'other', 'admin:settings')).toBeNull()
  })

  it('keeps only keys under admin:, so a module\'s own data is never overwritten', async () => {
    await expect(writeAdminKvValue(test, 'shop', 'carts', { x: 1 })).rejects.toThrow('An admin\'s value is kept under admin:…, not carts')
  })

  it('saves over the value the page loaded, and refuses when it changed since', async () => {
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hallo' })
    const loaded = (await readAdminKvValue(test, 'shop', 'admin:settings'))!.updatedAt.toISOString()
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hoi' }, loaded)
    expect((await readAdminKvValue(test, 'shop', 'admin:settings'))!.value).toEqual({ greeting: 'Hoi' })
    // The page still holds the first load: someone else saved meanwhile.
    await expect(writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Dag' }, loaded)).rejects.toMatchObject({ code: 'CONFLICT', key: 'common.errors.changedMeanwhile' })
    expect((await readAdminKvValue(test, 'shop', 'admin:settings'))!.value).toEqual({ greeting: 'Hoi' })
  })

  it('refuses a first save when a value was written after the page loaded none', async () => {
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hallo' }, null)
    await expect(writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Dag' }, null)).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await readAdminKvValue(test, 'shop', 'admin:settings'))!.value).toEqual({ greeting: 'Hallo' })
  })

  it('makes whatever the key held a plain value of its own that never expires', async () => {
    await test.owner.insert(moduleKvData).values({ module: 'shop', key: 'admin:settings', counter: 3, expiresAt: new Date(Date.now() + 60_000), accountId: '11111111-1111-4111-8111-111111111111' })
    // A value an account holds is not the admin's: reading gives none.
    expect(await readAdminKvValue(test, 'shop', 'admin:settings')).toBeNull()
    await writeAdminKvValue(test, 'shop', 'admin:settings', { greeting: 'Hallo' })
    const [row] = await test.owner.select().from(moduleKvData)
    expect(row).toMatchObject({ value: { greeting: 'Hallo' }, counter: null, accountId: null, expiresAt: null })
  })
})
