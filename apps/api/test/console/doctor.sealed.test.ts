import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createTestDatabase, type TestDatabase } from '@shadestack/core/db/testing'
import { createVault } from '@shadestack/core/services'
import { modules, providerSettings, webhookEndpoints } from '@shadestack/core/tables'
import { SEALED_SAMPLE_ROWS, sampleSealedValues, sealedValuesCheck } from '../../src/console/doctor.ts'

/* The doctor's sealed-values check on a real database: a bounded sample of core's stores, opened, nothing written. */
describe('the doctor\'s sealed-values check, on the database', () => {
  const SECRET = 'the current app secret of at least 32 characters'
  const OLD = 'the previous app secret of at least 32 characters'
  const LOST = 'a secret nobody has any more of at least 32 characters'
  const current = createVault(SECRET, 'shade:plugin-settings')
  const old = createVault(OLD, 'shade:plugin-settings')
  const lost = createVault(LOST, 'shade:plugin-settings')
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(() => test.drop())

  const snapshot = async () => ({
    plugins: await test.owner.select().from(modules).orderBy(modules.name),
    providers: await test.owner.select().from(providerSettings).orderBy(providerSettings.name),
    webhooks: await test.owner.select().from(webhookEndpoints).orderBy(webhookEndpoints.id)
  })

  it('opens plugins\', providers\' and webhooks\' sealed values with APP_SECRET and APP_SECRET_PREVIOUS, and writes nothing', async () => {
    await test.owner.insert(modules).values({ name: 'shop', secrets: { apiKey: current.seal('k1'), webhookSecret: old.seal('k2') } })
    await test.owner.insert(modules).values({ name: 'plain' })
    await test.owner.insert(providerSettings).values({ name: 'email', settings: {}, secrets: { password: current.seal('smtp') } })
    await test.owner.insert(webhookEndpoints).values({ url: 'https://hooks.example.org/a', events: ['shop.order'], secretSealed: lost.seal('signing') })
    const before = await snapshot()

    const env = { APP_SECRET: SECRET, APP_SECRET_PREVIOUS: OLD }
    const check = await sealedValuesCheck(env, () => sampleSealedValues(test.db))
    expect(check.status).toBe('failed')
    expect(check.message).toMatch(/^1 of 4 sealed values tried open with neither APP_SECRET nor APP_SECRET_PREVIOUS/)
    expect(await snapshot()).toEqual(before)

    await test.owner.delete(webhookEndpoints)
    expect(await sealedValuesCheck(env, () => sampleSealedValues(test.db))).toMatchObject({
      status: 'ok',
      message: 'Opened 3 of 3 sealed values tried: 2 with APP_SECRET, 1 with APP_SECRET_PREVIOUS. Run rotate-secrets to seal them all with APP_SECRET.'
    })
  })

  it('tries a bounded sample of each store, not everything', async () => {
    await test.owner.insert(webhookEndpoints).values(Array.from({ length: SEALED_SAMPLE_ROWS + 5 }, (_, i) => ({
      url: `https://hooks.example.org/${i}`, events: ['shop.order'], secretSealed: current.seal(`signing ${i}`)
    })))
    expect(await sampleSealedValues(test.db)).toHaveLength(SEALED_SAMPLE_ROWS)
  })

  it('says why when a store cannot be read, without the query drizzle sent', async () => {
    await test.owner.execute(sql`alter table modules rename to modules_elsewhere`)
    await expect(sampleSealedValues(test.db)).rejects.toThrow('Cannot read the stored sealed values: relation "modules" does not exist. Are the migrations applied?')
  })
})
