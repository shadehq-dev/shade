// What the team's own settings need, and the capability check the API runs, as the API registers them.
import { asTestContext } from '../../../../../test/testing/context.ts'
import '../../../../../modules/team/team/server/kept-data.ts'
import { activeCapabilityParams } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import type { OutgoingEmail } from '../../../../../kernel/ports.ts'
import { permissionRefused } from '../../../../../kernel/errors.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { setCapabilityCheck } from '../../../../../kernel/modules/capabilities/index.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { updateEmailSettings } from '../../../../../modules/email/email/server/email.ts'
import { recordSuppression } from '../../../../../modules/email/email/server/suppressions.ts'
import { erasePersonalData, findPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { runQueuedJobs } from '../../../../../kernel/queue/queue.ts'
import { cancelNotification, forgetNotifications, notify, notifyQueue, scheduledNotifications, sendDueNotifications } from '../../../../../modules/notify/notify/server/notify.ts'
import { registerNotificationMethod, unregisterNotificationMethod, type MethodDelivery } from '../../../../../modules/notify/notify/server/methods.ts'
import { registerProviderSetup } from '../../../../../kernel/providers/index.ts'
import { insertAccounts } from '../../../../testing/accounts.ts'

/*
 * Notify (decision 0013 point 20): a module tells a person something now or at a set time,
 * moves or calls it off by its key, and the worker sends what is due, once, by email.
 */

const salon = defineModule({ name: 'salon', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['email'] } } })
const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Test only' })
// Declares a second notification method, `text`, which tests give a provider of their own (decision 0002 point 9.6).
const clinic = defineModule({ name: 'clinic', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['email', 'text'] } } })
// Declares only `text`: nothing to fall back to.
const pager = defineModule({ name: 'pager', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['text'] } } })

const hour = 60 * 60_000

describe('notifications of plugins (decision 0013 point 20)', () => {
  let test: TestDatabase
  const sent: OutgoingEmail[] = []
  const texts: MethodDelivery[] = []
  let textReady = true
  const vault = createVault('notify-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
    registerProviderSetup({ name: 'text-test', configured: async () => textReady })
    registerNotificationMethod({ name: 'text', provider: 'text-test', needsOptIn: true, addressOf: person => `text:${person.email}`, send: async (_ctx, delivery) => (texts.push(delivery), 'sent') })
    await loadModules([salon, quiet, clinic, pager], { db: test.db, migrate: false })
    await updateEmailSettings(ctx(system), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
  })
  afterAll(async () => {
    unregisterNotificationMethod('text')
    await loadModules([], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    sent.length = 0
    texts.length = 0
    textReady = true
    setInstalledModuleSwitch(['salon', 'quiet', 'clinic', 'pager'], ['salon', 'quiet', 'clinic', 'pager'])
    for (const table of [tables.notifications, tables.emailLog, tables.queueOutbox, tables.notificationMethodChoices, tables.accounts]) await test.owner.delete(table)
  })

  const system: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'System' }
  function ctx(actor: Actor | null = null): ServiceContext {
    return asTestContext({ db: test.db, actor, via: actor ? 'admin' : 'api', vault, mail: { send: async (message: OutgoingEmail) => void sent.push(message) } })
  }
  const salonCtx = () => asModule(ctx(), 'salon')
  const reminder = (to = 'ann@example.org') => ({ to: { email: to }, subject: 'Je afspraak morgen', text: 'Tot morgen om 10:00.' })

  it('sends at once, or keeps it for its time, moves it by its key, and sends it once when due', async () => {
    await notify(salonCtx(), { ...reminder(), subject: 'Nu' })
    expect(sent.map(message => message.subject)).toEqual(['Nu'])
    const at = new Date(Date.now() + 24 * hour)
    await notify(salonCtx(), reminder(), { key: 'reminder:a1', at })
    await notify(salonCtx(), reminder('bob@example.org'), { key: 'reminder:b2', at: new Date(Date.now() + 48 * hour) })
    // The same key again moves it: one row, at the new time.
    await notify(salonCtx(), reminder(), { key: 'reminder:a1', at: new Date(at.getTime() + hour) })
    expect((await scheduledNotifications(test, 'salon')).map(row => [row.key, row.sendAt.getTime()])).toEqual([['reminder:a1', at.getTime() + hour], ['reminder:b2', expect.any(Number)]])
    // Not due yet: nothing goes. Due: it goes once, even when two workers look at the same moment.
    expect(await sendDueNotifications(ctx(system), at)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    const later = new Date(at.getTime() + 2 * hour)
    const runs = await Promise.all([sendDueNotifications(ctx(system), later), sendDueNotifications(ctx(system), later)])
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(1)
    expect(sent.at(-1)).toMatchObject({ to: ['ann@example.org'], subject: 'Je afspraak morgen', text: 'Tot morgen om 10:00.' })
    const [row] = await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:a1'))
    expect(row).toMatchObject({ status: 'sent', sentAt: later })
    await expect(sendDueNotifications(ctx())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('replaces a planned one by sending now when the key comes again with a time that has passed', async () => {
    const at = new Date(Date.now() + hour)
    await notify(salonCtx(), reminder(), { key: 'reminder:p9', at })
    await notify(salonCtx(), { ...reminder(), subject: 'Nu' }, { key: 'reminder:p9', at: new Date(Date.now() - hour) })
    expect(sent.map(message => message.subject)).toEqual(['Nu'])
    expect(await scheduledNotifications(test, 'salon')).toEqual([])
    expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 0, skipped: 0, failed: 0 })
    expect(sent).toHaveLength(1)
  })

  it('calls one off by its key, plans nothing when its change rolls back, and skips one whose plugin is off when due', async () => {
    const at = new Date(Date.now() + hour)
    await notify(salonCtx(), reminder(), { key: 'reminder:c3', at })
    expect(await cancelNotification(salonCtx(), 'reminder:c3')).toBe(true)
    expect(await cancelNotification(salonCtx(), 'reminder:c3')).toBe(false)
    await expect(test.db.transaction(async (tx) => {
      await notify(Object.create(salonCtx(), { db: { value: tx } }) as ServiceContext, reminder(), { key: 'reminder:d4', at })
      throw new Error('the booking did not go through')
    })).rejects.toThrow('the booking did not go through')
    expect(await scheduledNotifications(test, 'salon')).toEqual([])
    await notify(salonCtx(), reminder(), { key: 'reminder:e5', at })
    setInstalledModuleSwitch(['salon', 'quiet'], ['quiet'])
    expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(sent).toEqual([])
    expect((await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:e5')))[0]).toMatchObject({ status: 'skipped', error: 'The plugin is off' })
  })

  it('skips a planned message to a blocked address, with the error suppressed (decision 0013 point 22)', async () => {
    const at = new Date(Date.now() + hour)
    await notify(salonCtx(), reminder('blocked@example.org'), { key: 'reminder:z9', at })
    await recordSuppression(test.owner, { kind: 'complaint', address: 'blocked@example.org', source: 'brevo' })
    expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(sent).toEqual([])
    expect((await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:z9')))[0]).toMatchObject({ status: 'skipped', error: 'suppressed' })
  })

  it('waits on the queue with its time and key, moved and called off with it, and is sent by its job when due (decision 0007 point 8)', async () => {
    const jobs = async () => (await test.owner.select().from(tables.queueOutbox)).filter(row => !row.finishedAt).map(row => ({ queue: row.queue, key: row.key, runAt: row.runAt }))
    const at = new Date(Date.now() + 24 * hour)
    await notify(salonCtx(), reminder(), { key: 'reminder:f6', at })
    await notify(salonCtx(), reminder(), { key: 'reminder:f6', at: new Date(at.getTime() + hour) })
    await notify(salonCtx(), reminder('bob@example.org'), { key: 'reminder:g7', at })
    expect(await jobs()).toEqual([
      { queue: notifyQueue.name, key: 'salon:reminder:f6', runAt: new Date(at.getTime() + hour) },
      { queue: notifyQueue.name, key: 'salon:reminder:g7', runAt: at }
    ])
    await cancelNotification(salonCtx(), 'reminder:g7')
    expect((await jobs()).map(job => job.key)).toEqual(['salon:reminder:f6'])
    // Not due: its job waits. Due: the job sends it, once.
    expect(await runQueuedJobs(ctx(system), 1, at)).toEqual([])
    expect(await runQueuedJobs(ctx(system), 1, new Date(at.getTime() + 2 * hour))).toEqual([notifyQueue.name])
    expect(sent.map(message => message.to)).toEqual([['ann@example.org']])
    expect((await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:f6')))[0]).toMatchObject({ status: 'sent' })
    expect(await jobs()).toEqual([])
  })

  it('skips one only when notify itself is refused, and tries again when the check fails', async () => {
    const job = { attempt: 1, last: false, signal: new AbortController().signal }
    const status = async (key: string) => (await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, key)))[0]
    await notify(salonCtx(), reminder(), { key: 'reminder:k1', at: new Date(Date.now() + hour) })
    await notify(salonCtx(), reminder(), { key: 'reminder:k2', at: new Date(Date.now() + hour) })
    try {
      // The capability's own refusal (an optional notify an admin left off): skipped, said so.
      setCapabilityCheck(async (checkCtx, capability) => {
        if (capability === 'notify') throw permissionRefused('capability.notify', 'The salon plugin does not have the notify capability (left off)', { plugin: 'salon' })
        return activeCapabilityParams(checkCtx, capability)
      })
      await notifyQueue.handle(ctx(system), { id: (await status('reminder:k1'))!.id }, job)
      expect(await status('reminder:k1')).toMatchObject({ status: 'skipped', error: 'The plugin no longer has the notify capability' })

      // The check fails for another reason (its database): never taken for "skipped", it waits and its job tries again.
      setCapabilityCheck(async () => {
        throw new Error('the database went away')
      })
      const id = (await status('reminder:k2'))!.id
      await expect(notifyQueue.handle(ctx(system), { id }, job)).rejects.toThrow('the database went away')
      expect(await status('reminder:k2')).toMatchObject({ status: 'scheduled', sentAt: null })

      setCapabilityCheck(activeCapabilityParams)
      await notifyQueue.handle(ctx(system), { id }, job)
      expect(await status('reminder:k2')).toMatchObject({ status: 'sent' })
      expect(sent).toHaveLength(1)
    } finally {
      setCapabilityCheck(activeCapabilityParams)
    }
  })

  it('marks a planned one sent only once it went: a send cut off midway goes later, one still running is not sent twice', async () => {
    const job = { attempt: 1, last: false, signal: new AbortController().signal }
    await notify(salonCtx(), reminder(), { key: 'reminder:h8', at: new Date(Date.now() + hour) })
    const [row] = await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:h8'))
    // A try claimed it and is still sending: another try neither sends it nor finishes without it (the queue tries later).
    await test.owner.update(tables.notifications).set({ status: 'sending', sentAt: new Date() }).where(eq(tables.notifications.id, row!.id))
    await expect(notifyQueue.handle(ctx(system), { id: row!.id }, job)).rejects.toThrow(/being sent/)
    expect(sent).toEqual([])
    // The worker stopped while sending: long past the job's time, a later try sends it, and only then is it sent.
    await test.owner.update(tables.notifications).set({ sentAt: new Date(Date.now() - 10 * 60_000) }).where(eq(tables.notifications.id, row!.id))
    await notifyQueue.handle(ctx(system), { id: row!.id }, job)
    expect(sent.map(message => message.subject)).toEqual(['Je afspraak morgen'])
    expect((await test.owner.select().from(tables.notifications).where(eq(tables.notifications.id, row!.id)))[0]).toMatchObject({ status: 'sent', error: null })
  })

  it('refuses a plugin without the capability, core\'s own contexts, a planned one without a key, and odd messages', async () => {
    await expect(notify(asModule(ctx(), 'quiet'), reminder())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(notify(ctx(system), reminder())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const at = new Date(Date.now() + hour)
    await expect(notify(salonCtx(), reminder(), { at })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(notify(salonCtx(), reminder(), { key: 'reminder one', at })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(notify(salonCtx(), { ...reminder(), to: { email: 'not an address' } }, { key: 'x', at })).rejects.toMatchObject({ code: 'VALIDATION' })
    // A file goes only with a message sent at once: a planned one is never kept with it.
    const invoice = { filename: 'factuur.pdf', contentType: 'application/pdf' as const, content: 'JVBERi0=' }
    await expect(notify(salonCtx(), { ...reminder(), attachments: [invoice] }, { key: 'x', at })).rejects.toMatchObject({ code: 'VALIDATION' })
    sent.length = 0
    await notify(salonCtx(), { ...reminder(), subject: 'Je afspraak\nmorgen ' + 'x'.repeat(300), attachments: [invoice] })
    expect(sent).toMatchObject([{ attachments: [{ filename: 'factuur.pdf' }] }])
    // A subject is one line of at most 200 characters, whatever the caller built.
    expect(sent[0]!.subject).toMatch(/^Je afspraak morgen x+$/)
    expect(sent[0]!.subject).toHaveLength(200)
    await expect(cancelNotification(asModule(ctx(), 'quiet'), 'x')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  describe('methods (decision 0002 point 9.6)', () => {
    const clinicCtx = () => asModule(ctx(), 'clinic')
    const status = async (key: string) => (await test.owner.select().from(tables.notifications).where(eq(tables.notifications.key, key)))[0]
    /** Ann's account, with the notification methods she chose (her opt-in), as `chooseNotificationMethods` keeps them. */
    async function annChose(...methods: string[]): Promise<void> {
      const [found] = await test.owner.select({ id: tables.accounts.id }).from(tables.accounts).where(eq(tables.accounts.email, 'ann@example.org'))
      const account = found ?? (await insertAccounts(test.db, [{ email: 'ann@example.org', name: 'Ann' }]))[0]
      await test.owner.delete(tables.notificationMethodChoices)
      for (const [index, method] of methods.entries()) await test.owner.insert(tables.notificationMethodChoices).values({ accountId: account!.id, method, chosenAt: new Date(Date.now() + index) })
    }

    it('never takes a method the person did not opt into, though the plugin declares it and it is ready (threat: a method without opt-in)', async () => {
      await notify(clinicCtx(), reminder())
      await annChose()
      await notify(clinicCtx(), reminder())
      // Someone else's choice is not hers.
      const [bob] = await insertAccounts(test.db, [{ email: 'bob@example.org', name: 'Bob' }])
      await test.owner.insert(tables.notificationMethodChoices).values({ accountId: bob!.id, method: 'text' })
      await notify(clinicCtx(), reminder())
      expect(texts).toEqual([])
      expect(sent.map(message => message.to)).toEqual([['ann@example.org'], ['ann@example.org'], ['ann@example.org']])
    })

    it('goes through the methods the person chose, decided when it goes, and only those the plugin declares', async () => {
      const at = new Date(Date.now() + hour)
      await notify(clinicCtx(), reminder(), { key: 'reminder:t1', at })
      await notify(salonCtx(), reminder(), { key: 'reminder:t2', at })
      // She chose text after it was planned: it goes by text. The salon declares only email: email, as the fallback.
      await annChose('text')
      expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 2, skipped: 0, failed: 0 })
      expect(texts).toMatchObject([{ plugin: 'clinic', to: 'text:ann@example.org', subject: 'Je afspraak morgen', text: 'Tot morgen om 10:00.' }])
      expect(sent.map(message => message.to)).toEqual([['ann@example.org']])
      expect(await status('reminder:t1')).toMatchObject({ status: 'sent', methods: ['text'], error: null })
      expect(await status('reminder:t2')).toMatchObject({ status: 'sent', methods: ['email'], error: expect.stringMatching(/Fell back to email/) })
      // Both chosen: both take it.
      await annChose('text', 'email')
      texts.length = 0
      sent.length = 0
      await notify(clinicCtx(), reminder())
      expect([texts.length, sent.length]).toEqual([1, 1])
      // A file goes by email only, never through a notification method that would drop it.
      texts.length = 0
      sent.length = 0
      await annChose('text')
      await notify(clinicCtx(), { ...reminder(), attachments: [{ filename: 'factuur.pdf', contentType: 'application/pdf', content: 'JVBERi0=' }] })
      expect([texts.length, sent.length]).toEqual([0, 1])
    })

    it('falls back to email when a chosen method is not ready, and fails visibly when nothing can take it', async () => {
      await annChose('text')
      textReady = false
      await notify(clinicCtx(), reminder())
      expect([texts.length, sent.length]).toEqual([0, 1])
      const at = new Date(Date.now() + hour)
      await notify(clinicCtx(), reminder(), { key: 'reminder:u1', at })
      // Nothing to fall back to: refused at once, failed with the reason when planned, never skipped quietly.
      await expect(notify(asModule(ctx(), 'pager'), reminder())).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/No notification method/) })
      await notify(asModule(ctx(), 'pager'), reminder(), { key: 'reminder:u2', at })
      expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 1, skipped: 0, failed: 1 })
      expect(await status('reminder:u1')).toMatchObject({ status: 'sent', methods: ['email'], error: expect.stringMatching(/Fell back to email/) })
      expect(await status('reminder:u2')).toMatchObject({ status: 'failed', methods: [], error: expect.stringMatching(/No notification method/) })
      // Ready again: her choice counts again.
      textReady = true
      await notify(clinicCtx(), reminder())
      expect(texts).toHaveLength(1)
    })

    it('refuses a method name that is not one, in the capability', async () => {
      await expect(loadModules([defineModule({ name: 'odd', version: '1.0.0', description: 'Test only', capabilities: { notify: { methods: ['SMS!'] } } })], { db: test.db, migrate: false })).rejects.toThrow()
      await loadModules([salon, quiet, clinic, pager], { db: test.db, migrate: false })
    })
  })

  it('finds and erases the notifications to a person, planned ones too, and goes with the plugin', async () => {
    await notify(salonCtx(), reminder('Ann@Example.org'), { key: 'reminder:f6', at: new Date(Date.now() + hour) })
    await notify(salonCtx(), reminder('bob@example.org'), { key: 'reminder:g7', at: new Date(Date.now() + hour) })
    const found = await findPersonalData(ctx(system), { email: 'ann@example.org' })
    expect(JSON.stringify(found)).toContain('Tot morgen om 10:00.')
    await erasePersonalData(ctx(system), { email: 'ann@example.org' })
    expect((await scheduledNotifications(test, 'salon')).map(row => row.recipient)).toEqual(['bob@example.org'])
    expect(await forgetNotifications(test, 'salon')).toBe(1)
  })
})
