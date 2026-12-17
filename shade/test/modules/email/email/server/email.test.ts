// Accounts tells email which language an editor chose (registered at load, as in the API).
import { OutboundFailure } from '../../../../../kernel/outbound-errors.ts'
import '../../../../../modules/team/team/server/kept-data.ts'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
// The capability check the API runs (a module without `email` is refused), as the module manager registers it.
import '../../../../../modules/packages/packages/server/capabilities.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import { afterCommit, asModule, inTransaction, systemContext, type ServiceContext } from '../../../../../kernel/context.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { createBrevoDriver } from '../../../../../modules/email/email/server/drivers/brevo.ts'
import type { EmailDriver } from '../../../../../modules/email/email/server/drivers/types.ts'
import { emailQueue, getEmailSettings, isEmailConfigured, languageGroups, listEmailLog, sendEmail, sendTestEmail, updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
// Contacts tell email the language each contact last used (registered at load, as in the API).
import '../../../../../modules/contacts/contacts/server/contacts.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { updateAccountSettings } from '../../../../../modules/accounts/accounts/server/accounts.ts'
import { attachmentContent } from '../../../../../modules/email/email/shared/email.ts'
import { limitUsage } from '../../../../../modules/operations/limits/server/limit-usage.sql.ts'
import { setLimits } from '../../../../../modules/operations/limits/server/limits.ts'
import { testActor, testContext } from '../../../../testing/context.ts'
import { registerServicePortsFor } from '../../../../../kernel/service-ports.ts'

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

describe('email service', () => {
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

  const context = (role: 'admin' | 'editor' = 'admin', mail = true): ServiceContext => testContext(test.db, {
    actor: testActor(role),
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
    await expect(sendEmail(context(), { to: ['ann@example.org'], subject: 'x', text: 'y' }, { source: 'test' })).rejects.toMatchObject({ code: 'CONFLICT' })

    const view = await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    expect(view).toMatchObject({ configured: true, secrets: { smtpPassword: true, brevoApiKey: false }, settings: { fromAddress: 'info@example.org' } })
    const [row] = await test.owner.select().from(tables.providerSettings)
    expect(JSON.stringify(row)).not.toContain('geheim123')
    expect(await isEmailConfigured(test)).toBe(true)

    // Brevo needs its key before it is ready.
    expect((await updateEmailSettings(context(), { ...settings, driver: 'brevo' })).configured).toBe(false)
    expect((await updateEmailSettings(context(), { ...settings, driver: 'brevo', brevoApiKey: 'xkeysib' })).configured).toBe(true)

    await expect(updateEmailSettings(context('editor'), settings)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateEmailSettings(context(), { ...settings, fromAddress: 'not an address' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A blank secret is refused, not silently kept: absent keeps the stored one, null removes it.
    await expect(updateEmailSettings(context(), { ...settings, smtpPassword: '   ' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('sends from the configured sender and logs every attempt without the body', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Persoonlijke tekst', replyTo: 'bob@example.org' }, { source: 'forms' })
    expect(sent).toEqual([{ to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Persoonlijke tekst', replyTo: 'bob@example.org', from: { name: 'Voorbeeld', address: 'info@example.org' } }])

    failWith = 'Connection refused'
    await expect(sendTestEmail(context(), { to: 'admin@example.org' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'email.errors.mailServerUnreachable', message: 'Could not connect to the mail server' })

    const log = await listEmailLog(context(), {})
    expect(log.items).toMatchObject([
      { subject: 'SHADE test email', source: 'test', status: 'failed', error: 'Connection refused' },
      { subject: 'Nieuw bericht', source: 'forms', status: 'sent', to: ['ann@example.org'] }
    ])
    expect(JSON.stringify(await test.owner.select().from(tables.emailLog))).not.toContain('Persoonlijke tekst')
  })

  it('sends core\'s own email only as the system or an admin, never as an editor or nobody (decision 0010 point 16)', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const message = { to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Tekst' }
    await expect(sendEmail(context('editor'), message, { source: 'forms' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(sendEmail(Object.create(context(), { actor: { value: null } }) as ServiceContext, message, { source: 'forms' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    // The services that send mail for a person, an editor too, send it as the system.
    await sendEmail(systemContext(context('editor'), 'forms'), message, { source: 'forms' })
    expect(sent).toHaveLength(1)
  })

  it('refuses to send from inside a transaction, and sends after it', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const message = { to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'Tekst' }
    await expect(inTransaction(context(), tx => sendEmail(tx, message, { source: 'forms' }))).rejects.toThrow('outside a transaction')
    expect(sent).toEqual([])
    await inTransaction(context(), tx => afterCommit(tx, async () => void await sendEmail(context(), message, { source: 'forms' })))
    expect(sent).toHaveLength(1)
  })

  it('sends files with an email, keeps them while it waits to be tried again, and refuses odd ones', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const invoice = { filename: 'factuur-2026-0001.pdf', contentType: 'application/pdf' as const, content: attachmentContent(new TextEncoder().encode('%PDF-1.4 factuur')) }
    failWith = 'Connection refused'
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Je factuur', text: 'Bijgevoegd.', attachments: [invoice] }, { source: 'shop' })
    // The message, with its file, waits on the queue, not in the log.
    const [job] = await test.owner.select().from(tables.queueOutbox)
    expect(job).toMatchObject({ queue: emailQueue.name, payload: { message: { attachments: [invoice] } } })
    failWith = null
    await runQueuedJobs(context(), 1)
    expect(sent).toMatchObject([{ subject: 'Je factuur', attachments: [invoice] }])
    expect(atob(sent[0]!.attachments![0]!.content)).toBe('%PDF-1.4 factuur')
    // A name with a path, a type not on the list, or more than 10 MB together is refused, and logged.
    for (const attachments of [
      [{ ...invoice, filename: '../factuur.pdf' }],
      [{ ...invoice, contentType: 'text/html' }],
      [{ ...invoice, content: 'not base64!' }],
      [{ ...invoice, content: attachmentContent(new Uint8Array(6 * 1024 * 1024)) }, { ...invoice, content: attachmentContent(new Uint8Array(5 * 1024 * 1024)) }]
    ]) {
      await expect(sendEmail(context(), { to: ['ann@example.org'], subject: 'Je factuur', text: 'x', attachments: attachments as never }, { source: 'shop' })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('logs mail over the day\'s limit as limited and sends it not, but always sends SHADE\'s own account and security mail (decision 0004 point 15)', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    setLimits({ 'emails-per-day': 2 })
    try {
      await test.owner.insert(limitUsage).values({ limit: 'emails-per-day', period: '', used: 2, takenAt: new Date() })
      const result = await sendEmail(context(), { to: ['ann@example.org'], subject: 'Je bestelling', text: 'x' }, { source: 'shop' })
      expect(result).toEqual({ sent: [], suppressed: [], limited: true })
      await sendEmail(context(), { to: ['ann@example.org'], subject: 'Nieuw wachtwoord', text: 'https://admin.example.org/reset?token=x' }, { source: 'password-reset', link: true })
      await sendEmail(context(), { to: ['admin@example.org'], subject: 'Waarschuwing', text: 'x' }, { source: 'alerts' })
      expect(sent.map(message => message.subject)).toEqual(['Nieuw wachtwoord', 'Waarschuwing'])
      expect((await listEmailLog(context(), { status: 'limited' })).items).toMatchObject([{ subject: 'Je bestelling', source: 'shop', status: 'limited' }])
    } finally {
      setLimits()
    }
  })

  it('never keeps an email with a sign-in or reset link, not even to try again', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    failWith = 'Connection refused'
    // The caller carries on (the person asks for a new link); the log shows the failure without the message.
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Nieuw wachtwoord', text: 'https://admin.example.org/reset?token=geheim' }, { source: 'password-reset', link: true })
    const rows = await test.owner.select().from(tables.emailLog)
    expect(rows).toMatchObject([{ subject: 'Nieuw wachtwoord', source: 'password-reset', status: 'failed' }])
    expect(JSON.stringify(rows)).not.toContain('token=geheim')
    expect(await test.owner.select().from(tables.queueOutbox)).toEqual([])
  })

  it('labels a module\'s email with the module itself, and refuses a source it names', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await loadModules([{ name: 'shop', version: '1.0.0', description: 'Sends email', capabilities: { email: {} } }, { name: 'quiet', version: '1.0.0', description: 'Sends none' }], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch(['shop', 'quiet'], ['shop', 'quiet'])
    try {
      await sendEmail(asModule(context(), 'shop'), { to: ['ann@example.org'], subject: 'Je bestelling', text: 'x' })
      await expect(sendEmail(asModule(context(), 'shop'), { to: ['ann@example.org'], subject: 'Vermomd', text: 'x' }, { source: 'password-reset' }))
        .rejects.toMatchObject({ code: 'FORBIDDEN' })
      // A link mail skips the blocked addresses and the day's limit: SHADE's own sign-in and reset links only, never a
      // module's mail (decisions 0013 point 22.3, 22.0002 point 17.4).
      await test.owner.insert(tables.emailSuppressions).values({ address: 'gone@example.org', reason: 'complaint', source: 'manual' })
      await expect(sendEmail(asModule(context(), 'shop'), { to: ['gone@example.org'], subject: 'Toch', text: 'x' }, { link: true }))
        .rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(await test.owner.select({ address: tables.emailSuppressions.address }).from(tables.emailSuppressions)).toEqual([{ address: 'gone@example.org' }])
      await expect(sendEmail(asModule(context(), 'quiet'), { to: ['ann@example.org'], subject: 'Stil', text: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(await test.owner.select({ subject: tables.emailLog.subject, source: tables.emailLog.source }).from(tables.emailLog))
        .toEqual([{ subject: 'Je bestelling', source: 'shop' }])
    } finally {
      await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
      setInstalledModuleSwitch([], [])
    }
  })

  it('does not lose an email when the provider is down: it tries again later, then gives up', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    failWith = 'Connection refused'
    // The caller is not told: the message waits in the log.
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Je afspraak', text: 'Persoonlijke tekst' }, { source: 'bookings' })
    // The source is only a label: mail labelled 'test' is retried like any other (architecture review, bug 9).
    await sendEmail(context(), { to: ['ann@example.org'], subject: 'Ook later', text: 'x' }, { source: 'test' })
    expect((await test.owner.select().from(tables.emailLog).where(eq(tables.emailLog.subject, 'Ook later')))[0]).toMatchObject({ status: 'retrying' })
    // Erased meanwhile (its person asked, decision 0017): the waiting email is not sent.
    await test.owner.delete(tables.emailLog).where(eq(tables.emailLog.subject, 'Ook later'))
    const [waiting] = await test.owner.select().from(tables.emailLog)
    expect(waiting).toMatchObject({ status: 'retrying', attempts: 1, error: 'Connection refused' })
    expect(JSON.stringify(waiting)).not.toContain('Persoonlijke tekst')

    // The provider is back: the queue's next try sends it, and the job keeps nothing of it.
    failWith = null
    await runQueuedJobs(context(), 1)
    expect(sent).toMatchObject([{ to: ['ann@example.org'], subject: 'Je afspraak' }])
    expect(await test.owner.select().from(tables.emailLog)).toMatchObject([{ status: 'sent', attempts: 2, error: null }])
    expect(JSON.stringify(await test.owner.select().from(tables.queueOutbox))).not.toContain('Persoonlijke tekst')

    // Down for good: five more tries (the queue's backoff), then it is marked failed.
    failWith = 'Connection refused'
    await sendEmail(context(), { to: ['bob@example.org'], subject: 'Je bestelling', text: 'Nog een tekst' }, { source: 'shop' })
    for (let attempt = 1; attempt <= emailQueue.retries + 1; attempt++) await runQueuedJobs(context(), attempt)
    const [gaveUp] = await test.owner.select().from(tables.emailLog).where(eq(tables.emailLog.subject, 'Je bestelling'))
    expect(gaveUp).toMatchObject({ status: 'failed', attempts: 6, error: 'Connection refused' })
    expect((await listEmailLog(context(), {})).items.find(item => item.subject === 'Je bestelling')).toMatchObject({ status: 'failed', attempts: 6 })
    expect(sent).toHaveLength(1)
  })

  it('skips on a later try an address blocked while the email waited, and sends nothing when nobody is left', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    failWith = 'Connection refused'
    await sendEmail(context(), { to: ['ann@example.org', 'bob@example.org'], subject: 'Twee', text: 'x' }, { source: 'bookings' })
    await sendEmail(context(), { to: ['gone@example.org'], subject: 'Een', text: 'x' }, { source: 'bookings' })
    // An admin blocks addresses (or a hard bounce comes in) while the emails wait for their next try.
    await test.owner.insert(tables.emailSuppressions).values([{ address: 'bob@example.org', reason: 'manual', source: 'admin' }, { address: 'gone@example.org', reason: 'hard', source: 'smtp' }])
    failWith = null
    await runQueuedJobs(context(), 1)
    expect(sent.map(message => message.to)).toEqual([['ann@example.org']])
    const entries = await test.owner.select().from(tables.emailLog)
    expect(entries.find(entry => entry.subject === 'Twee')).toMatchObject({ status: 'sent' })
    expect(entries.find(entry => entry.subject === 'Een')).toMatchObject({ status: 'suppressed' })
  })

  it('waits while the provider\'s breaker is open: the email stays retrying, its try not counted (decision 0018 point 13)', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const [entry] = await test.owner.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Je afspraak', source: 'bookings', status: 'retrying', attempts: 1, error: 'Connection refused' }).returning()
    const job = { logId: entry!.id, message: { to: ['ann@example.org'], subject: 'Je afspraak', text: 'x' } as never }
    const open = new OutboundFailure('open', 'smtp.example.org:587', 'SHADE stopped calling smtp.example.org:587 after repeated failures; it tries again at 14:32 UTC', Date.now() + 30_000)
    const down = registerServicePortsFor(Object.create(context()), { mail: { send: async () => {
      throw open
    } } }) as ServiceContext
    await expect(emailQueue.handle(down, job, { attempt: 2, last: false, signal: new AbortController().signal })).rejects.toBe(open)
    expect(await test.owner.select().from(tables.emailLog)).toMatchObject([{ status: 'retrying', attempts: 1, error: 'Connection refused' }])
  })

  it('lets a try that was cut off and failed late change nothing once the email was sent by another try', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const [entry] = await test.owner.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Je afspraak', source: 'bookings', status: 'retrying', error: 'Connection refused' }).returning()
    const message = { to: ['ann@example.org'], subject: 'Je afspraak', text: 'x' }
    const job = { logId: entry!.id, message: message as never }
    // The first try hangs at the provider and fails when it finally answers.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = registerServicePortsFor(Object.create(context()), { mail: { send: async () => {
      await held
      throw new Error('Timed out')
    } } }) as ServiceContext
    const first = emailQueue.handle(slow, job, { attempt: 1, last: false, signal: new AbortController().signal })
    const failed = first.catch((error: unknown) => error)
    // The queue gave the job again, and the second try sent it.
    await emailQueue.handle(context(), job, { attempt: 2, last: false, signal: new AbortController().signal })
    expect(await test.owner.select().from(tables.emailLog)).toMatchObject([{ status: 'sent', attempts: 3, error: null }])
    release()
    expect(await failed).toMatchObject({ message: 'Timed out' })
    expect(await test.owner.select().from(tables.emailLog)).toMatchObject([{ status: 'sent', attempts: 3, error: null }])
  })

  it('records an email a slow try sent after the entry was given up as sent: what happened wins', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const [entry] = await test.owner.insert(tables.emailLog).values({ to: ['ann@example.org'], subject: 'Laat verstuurd', source: 'bookings', status: 'retrying', error: 'Connection refused' }).returning()
    const job = { logId: entry!.id, message: { to: ['ann@example.org'], subject: 'Laat verstuurd', text: 'x' } as never }
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = registerServicePortsFor(Object.create(context()), { mail: { send: async () => {
      await held
    } } }) as ServiceContext
    const sending = emailQueue.handle(slow, job, { attempt: 3, last: true, signal: new AbortController().signal })
    // Meanwhile the queue gave it up.
    await emailQueue.giveUp!(context(), job, new Error('Timed out'))
    expect((await test.owner.select().from(tables.emailLog).where(eq(tables.emailLog.id, entry!.id)))[0]).toMatchObject({ status: 'failed' })
    release()
    await sending
    expect((await test.owner.select().from(tables.emailLog).where(eq(tables.emailLog.id, entry!.id)))[0]).toMatchObject({ status: 'sent', error: null })
  })

  it('logs mails refused before sending, and filters the log by status', async () => {
    await expect(sendEmail(context(), { to: ['ann@example.org'], subject: 'Nieuw bericht', text: 'y' }, { source: 'forms' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await expect(sendEmail(context(), { to: ['geen adres'], subject: 'Kapot', text: 'y' }, { source: 'forms' })).rejects.toMatchObject({ code: 'VALIDATION' })
    failWith = 'Connection refused'
    await sendEmail(context(), { to: ['bob@example.org'], subject: 'Later', text: 'y' }, { source: 'forms' })

    const failed = (await listEmailLog(context(), { status: 'failed' })).items
    expect(failed.map(entry => [entry.subject, entry.error])).toEqual([
      ['Kapot', expect.stringContaining('Invalid input')],
      ['Nieuw bericht', 'Email is not set up']
    ])
    const waiting = (await listEmailLog(context(), { status: 'retrying' })).items
    expect(waiting).toMatchObject([{ subject: 'Later', status: 'retrying' }])
    expect((await listEmailLog(context(), { status: 'sent' })).items).toEqual([])
  })

  it('logs a message that is no object with no recipients or subject, refuses core\'s mail without a source, and needs a ready driver without a mail port', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await expect(sendEmail(context(), null as never, { source: 'forms' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(sendEmail(context(), { to: 'ann@example.org', subject: 7, text: 'y' } as never, { source: 'forms' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listEmailLog(context(), { status: 'failed' })).items).toMatchObject([{ to: [], subject: '' }, { to: [], subject: '' }])
    // Core's own mail names its label; nothing is logged without one.
    await expect(sendEmail(context(), { to: ['ann@example.org'], subject: 'x', text: 'y' })).rejects.toThrow('Core\'s own email names its source')
    expect((await listEmailLog(context(), {})).items).toHaveLength(2)
    // Without a mail port of its own, the stored settings must be ready to send: Brevo without its key is not.
    await updateEmailSettings(context(), { ...settings, driver: 'brevo' })
    await expect(sendEmail(context('admin', false), { to: ['ann@example.org'], subject: 'Brevo', text: 'y' }, { source: 'forms' })).rejects.toMatchObject({ code: 'CONFLICT', key: 'email.errors.notSetUp' })
    expect(sent).toEqual([])
  })

  it('refuses to switch email off while accounts or a module need it (decision 6)', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    await updateAccountSettings(context(), { enabled: true })
    // Brevo without a key cannot send: refused, and the settings stay as they were.
    await expect(updateEmailSettings(context(), { ...settings, driver: 'brevo' })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Email is still needed by accounts: switch them off first' })
    expect((await getEmailSettings(context())).configured).toBe(true)
    // Other changes that keep it working are fine.
    expect((await updateEmailSettings(context(), { ...settings, fromName: 'Voorbeeld Fietsenstalling' })).configured).toBe(true)
  })

  it('says when a stored secret can no longer be opened', async () => {
    await updateEmailSettings(context(), { ...settings, driver: 'brevo', brevoApiKey: 'xkeysib' })
    // The server's APP_SECRET changed: the vault cannot open the stored key any more.
    const otherVault = Object.create(context(), { vault: { value: createVault('another-secret-that-is-long-enough-to-use') } }) as ServiceContext
    expect(await getEmailSettings(otherVault)).toMatchObject({ configured: false, secretUnreadable: true, secrets: { brevoApiKey: true } })
  })

  it('writes the test email in the language of the admin who sends it', async () => {
    await updateEmailSettings(context(), { ...settings, smtpPassword: 'geheim123' })
    const [dutch] = await test.owner.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'nl' }).returning()
    await sendTestEmail(Object.create(context(), { actor: { value: { id: dutch!.id, role: 'admin', name: 'Anna' } } }) as ServiceContext, { to: 'anna@example.org' })
    expect(sent[0]).toMatchObject({ subject: 'SHADE-testmail', text: 'Dit is een testmail van je SHADE-site. E-mail werkt.' })
  })
})

describe('the language of each recipient (batch ES2)', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  it('groups by tag: an editor\'s admin language, else the language a contact last used, else the site\'s default', async () => {
    await test.owner.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'fr', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never })
    await test.owner.insert(tables.teamMembers).values({ email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'en' })
    await test.owner.insert(tables.contacts).values([{ email: 'jonas@example.org', language: 'de-AT' }, { email: 'anna@example.org', language: 'nl' }, { email: 'piet@example.org', language: null }])
    expect(await languageGroups(test, ['jonas@example.org', 'Anna@example.org', 'piet@example.org', 'someone@example.org'])).toEqual([
      { language: 'de-AT', to: ['jonas@example.org'] },
      { language: 'en', to: ['Anna@example.org'] },
      { language: 'fr', to: ['piet@example.org', 'someone@example.org'] }
    ])
  })
})
