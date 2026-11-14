import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../../kernel/hooks.ts'
import { log } from '../../../../../kernel/log.ts'
import type { EmailDriver } from '../../../../../kernel/ports.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../features/audit/server/audit.ts'
import { driverFor, isConfigured, PROVIDER, stored } from '../../../../../features/email/server/drivers/chosen.ts'
import { providerSettings } from '../../../../../exports/tables.ts'
import type { EmailSettings } from '../../../../../features/email/shared/email.ts'

/*
 * The email settings as stored and the driver they choose (decision 0010 point 29): shared by sending and the bounces.
 */
describe.skipIf(!TEST_DATABASE_URL)('the chosen email driver', () => {
  let test: TestDatabase
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')
  const smtp: EmailSettings = { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info' } }
  const brevo: EmailSettings = { ...smtp, driver: 'brevo', smtp: { ...smtp.smtp, host: '' } }
  const ctx = (mail?: EmailDriver): ServiceContext => ({
    db: test.db, log, trace, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }, hooks: noopHooks, vault, ...(mail ? { mail } : {})
  })
  const save = (settings: unknown, secrets: Record<string, string> = {}) =>
    test.db.insert(providerSettings).values({ name: PROVIDER, settings: settings as Record<string, unknown>, secrets }).onConflictDoUpdate({ target: providerSettings.name, set: { settings: settings as Record<string, unknown>, secrets } })

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(providerSettings)
  })

  it('reads no settings before they are saved, or when what is stored no longer checks out', async () => {
    expect(await stored(test.db)).toEqual({ settings: null, secrets: { smtpPassword: false, brevoApiKey: false } })
    await save({ driver: 'carrier-pigeon' }, { brevoApiKey: vault.seal('key') })
    expect(await stored(test.db)).toEqual({ settings: null, secrets: { smtpPassword: false, brevoApiKey: true } })
    await save(smtp)
    expect((await stored(test.db)).settings).toEqual(smtp)
  })

  it('is set up with an SMTP host, or with Brevo\'s API key', () => {
    const none = { smtpPassword: false, brevoApiKey: false }
    expect(isConfigured(null, none)).toBe(false)
    expect(isConfigured(smtp, none)).toBe(true)
    expect(isConfigured({ ...smtp, smtp: { ...smtp.smtp, host: '' } }, none)).toBe(false)
    expect(isConfigured(brevo, none)).toBe(false)
    expect(isConfigured(brevo, { ...none, brevoApiKey: true })).toBe(true)
  })

  it('uses the context\'s driver when it has one (tests), whatever the settings', async () => {
    const mail: EmailDriver = { send: async () => undefined }
    expect(await driverFor(ctx(mail), brevo)).toBe(mail)
  })

  it('refuses Brevo without its API key, and gives a driver with one or for SMTP', async () => {
    await expect(driverFor(ctx(), brevo)).rejects.toMatchObject({ code: 'CONFLICT', key: 'email.errors.noBrevoKey' })
    await save(brevo, { brevoApiKey: vault.seal('brevo-key') })
    expect(typeof (await driverFor(ctx(), brevo)).send).toBe('function')
    expect(typeof (await driverFor(ctx(), smtp)).send).toBe('function')
  })
})
