import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { createVault } from '../../../platform/vault'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createBrevoDriver } from './drivers/brevo'
import type { EmailDriver } from './drivers/types'
import { getEmailSettings, isEmailConfigured, listEmailLog, sendEmail, sendTestEmail, updateEmailSettings } from './email'

describe('Brevo driver', () => {
  it('posts the message to the API with the key, and reports refusals', async () => {
    const calls: { url: string, init: RequestInit }[] = []
    let status = 201
    const driver = createBrevoDriver({
      apiKey: 'xkeysib-test',
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, init })
        return new Response(JSON.stringify(status === 201 ? { messageId: '1' } : { message: 'Key not found' }), { status })
      }) as typeof fetch
    })
    await driver.send({ to: ['ann@example.org'], subject: 'Hoi', text: 'Tekst', replyTo: 'bob@example.org', from: { name: 'Voorbeeld', address: 'info@example.org' } })
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email')
    expect((calls[0]!.init.headers as Record<string, string>)['api-key']).toBe('xkeysib-test')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      sender: { name: 'Voorbeeld', email: 'info@example.org' },
      to: [{ email: 'ann@example.org' }],
      subject: 'Hoi',
      textContent: 'Tekst',
      replyTo: { email: 'bob@example.org' }
    })
    status = 401
    await expect(driver.send({ to: ['ann@example.org'], subject: 'x', text: 'y', from: { name: 'H', address: 'h@example.org' } })).rejects.toThrow('Brevo answered 401: Key not found')
  })
})

describe.skipIf(!TEST_DATABASE_URL)('email service', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let failWith: string | null
  const vault = createVault('a-test-secret-that-is-long-enough-to-use')

  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    failWith = null
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (role: 'admin' | 'editor' = 'admin', mail = true): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get storage(): never {
      throw new Error('unused')
    },
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault,
    ...(mail
      ? {
          mail: {
            send: async (message) => {
              if (failWith) throw new Error(failWith)
              sent.push(message)
            }
          }
        }
      : {})
  })

  const settings = { driver: 'smtp' as const, fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }

  it('stores settings with sealed secrets, and knows when it can send', async () => {
    expect(await getEmailSettings(context())).toMatchObject({ settings: null, configured: false })
    await expect(sendEmail(context(), { to: ['ann@example.org'], subject: 'x', text: 'y' }, 'test')).rejects.toMatchObject({ code: 'CONFLICT' })

    const view = await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    expect(view).toMatchObject({ configured: true, secrets: { smtpPassword: true, brevoApiKey: false }, settings: { fromAddress: 'info@example.org' } })
    const [row] = await test.db.select().from(tables.serviceSettings)
    expect(JSON.stringify(row)).not.toContain('geheim123')
    expect(await isEmailConfigured(test.db)).toBe(true)

    // Brevo needs its key before it is ready.
    expect((await updateEmailSettings(context(), { ...settings, driver: 'brevo' })).configured).toBe(false)
    expect((await updateEmailSettings(context(), { ...settings, driver: 'brevo', brevoApiKey: 'xkeysib' })).configured).toBe(true)

    await expect(updateEmailSettings(context('editor'), settings)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateEmailSettings(context(), { ...settings, fromAddress: 'not an address' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('sends from the configured sender and logs every attempt without the body', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Persoonlijke tekst', replyTo: 'bob@example.org' }, 'contact-form')
    expect(sent).toEqual([{ to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Persoonlijke tekst', replyTo: 'bob@example.org', from: { name: 'Voorbeeld', address: 'info@example.org' } }])

    failWith = 'Connection refused'
    await expect(sendTestEmail(context(), { to: 'admin@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Sending failed: Connection refused' })

    const log = await listEmailLog(context(), {})
    expect(log.items).toMatchObject([
      { subject: 'SHADE test email', source: 'test', status: 'failed', error: 'Connection refused' },
      { subject: 'Nieuw bericht', source: 'contact-form', status: 'sent', to: ['ann@example.org'] }
    ])
    expect(JSON.stringify(await test.db.select().from(tables.emailLog))).not.toContain('Persoonlijke tekst')
  })
})
