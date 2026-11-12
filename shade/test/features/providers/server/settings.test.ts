import { eq, sql } from 'drizzle-orm'
import * as z from 'zod'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { createVault, type Vault } from '../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { providerSettings } from '../../../../features/providers/server/providers.sql.ts'
import { readCoreSettings, readProviderSecrets, readProviderSettings, writeCoreSettings, writeProviderSettings } from '../../../../features/providers/server/settings.ts'

/*
 * The store of providers' settings (decision 0010 point 4): settings in the clear, secrets sealed with the vault and
 * never handed back except to server code; core's own rows (retention, alerts, backups) read through a schema.
 */
describe.skipIf(!TEST_DATABASE_URL)('provider settings storage', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (withVault: Vault | null = vault): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    ...(withVault ? { vault: withVault } : {})
  })
  const write = (secrets: Record<string, string | null | undefined>, settings: Record<string, unknown> = { host: 'smtp.example.org' }, ctx = context()) =>
    test.db.transaction(tx => writeProviderSettings(tx, ctx, 'test-mail', settings, secrets))
  const secrets = () => readProviderSecrets(context(), 'test-mail', ['password', 'apiKey'])

  it('seals a secret, replaces it with a string, removes it with null and keeps it when absent', async () => {
    expect(await write({ password: ' geheim123 ', apiKey: 'key-1' })).toEqual(['password', 'apiKey'])
    const [row] = await test.db.select().from(providerSettings)
    expect(JSON.stringify(row)).not.toContain('geheim123')
    expect(await secrets()).toEqual({ password: 'geheim123', apiKey: 'key-1' })
    expect(await readProviderSettings(test.db, 'test-mail')).toEqual({ settings: { host: 'smtp.example.org' }, secrets: { password: true, apiKey: true } })

    // Absent keeps it (and is no change); null removes it; null for one that is not there is no change either.
    expect(await write({ apiKey: undefined }, { host: 'smtp.example.net' })).toEqual([])
    expect(await secrets()).toEqual({ password: 'geheim123', apiKey: 'key-1' })
    expect(await write({ apiKey: null, other: null })).toEqual(['apiKey'])
    expect(await secrets()).toEqual({ password: 'geheim123', apiKey: null })
    expect(await write({ password: 'nieuw' })).toEqual(['password'])
    expect(await secrets()).toEqual({ password: 'nieuw', apiKey: null })
  })

  it('refuses a blank secret instead of silently keeping the stored one, and a secret without a vault', async () => {
    await write({ password: 'geheim123' })
    await expect(write({ password: '   ' })).rejects.toThrow(/blank/)
    await expect(write({ password: 'nieuw' }, {}, context(null))).rejects.toThrow(/vault/)
    expect(await secrets()).toEqual({ password: 'geheim123', apiKey: null })
    // Without a vault nothing is readable; with another vault the seal cannot be opened: null, never an error.
    expect(await readProviderSecrets({ db: test.db }, 'test-mail', ['password'])).toEqual({ password: null })
    expect(await readProviderSecrets({ db: test.db, vault: createVault('another-secret-that-is-long-enough-too') }, 'test-mail', ['password'])).toEqual({ password: null })
    expect(await readProviderSecrets(context(), 'never-set-up', ['password'])).toEqual({ password: null })
  })

  it('lets two saves of one provider at the same time keep each other\'s secret', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let wrote!: () => void
    const written = new Promise<void>((resolve) => {
      wrote = resolve
    })
    // The first save writes its secret and holds its transaction open; the second starts meanwhile.
    const first = test.db.transaction(async (tx) => {
      await writeProviderSettings(tx, context(), 'test-mail', {}, { password: 'geheim123' })
      wrote()
      await held
    })
    await written
    const second = write({ apiKey: 'key-1' }, {})
    for (let tries = 0; ; tries++) {
      const [row] = await test.db.execute<{ count: string }>(sql`select count(*)::text as count from pg_locks
        join pg_stat_activity on pg_stat_activity.pid = pg_locks.pid where not granted and datname = current_database()`)
      if (Number(row!.count) >= 1) break
      if (tries > 200) throw new Error('The second save never waited')
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    release()
    await Promise.all([first, second])
    expect(await secrets()).toEqual({ password: 'geheim123', apiKey: 'key-1' })
  })

  it('reads core\'s own rows through their schema: a row missing or no longer fitting reads as the fallback', async () => {
    const Rules = z.object({ rules: z.record(z.string(), z.boolean()) })
    const fallback = { rules: {} }
    expect(await readCoreSettings(test.db, 'test-alerts', Rules, fallback)).toEqual(fallback)
    await test.db.transaction(tx => writeCoreSettings(tx, context(), 'test-alerts', { rules: { limits: false } }))
    expect(await readCoreSettings(test.db, 'test-alerts', Rules, fallback)).toEqual({ rules: { limits: false } })
    await test.db.update(providerSettings).set({ settings: { rules: { limits: 'no' } } }).where(eq(providerSettings.name, 'test-alerts'))
    expect(await readCoreSettings(test.db, 'test-alerts', Rules, fallback)).toEqual(fallback)
  })
})
