// What the team's own settings need, and the capability check the API runs, as the API registers them.
import '../../../../features/team/server/kept-data.ts'
import { activeCapabilityParams } from '../../../../features/plugin-manager/server/capabilities.ts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { loadPlugins } from '../../../../exports/plugins.ts'
import type { Actor } from '../../../../kernel/actor.ts'
import { asPlugin, type ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import type { OutgoingEmail } from '../../../../kernel/ports.ts'
import { permissionRefused } from '../../../../kernel/errors.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import { setCapabilityCheck } from '../../../../kernel/plugins/capabilities/index.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { updateEmailSettings } from '../../../../features/email/server/email.ts'
import { recordSuppression } from '../../../../features/email/server/suppressions.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { runQueuedJobs } from '../../../../features/queue/server/queue.ts'
import { cancelNotification, forgetNotifications, notify, notifyQueue, scheduledNotifications, sendDueNotifications } from '../../../../features/notify/server/notify.ts'

/*
 * Notify (decision 0010 point 25): a plugin tells a person something now or at a set time,
 * moves or calls it off by its key, and the worker sends what is due, once, by email.
 */

const salon = definePlugin({ name: 'salon', version: '1.0.0', description: 'Test only', capabilities: { notify: { channels: ['email'] } } })
const quiet = definePlugin({ name: 'quiet', version: '1.0.0', description: 'Test only' })

const hour = 60 * 60_000

describe('notifications of plugins (decision 0010 point 25)', () => {
  let test: TestDatabase
  const sent: OutgoingEmail[] = []
  const vault = createVault('notify-test-secret-0123456789abcdef-0123456789')
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadPlugins([salon, quiet], { db: test.db, migrate: false })
    await updateEmailSettings(ctx(system), { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@voorbeeld.test', smtp: { host: 'smtp.voorbeeld.test', port: 587, secure: false, username: '' } })
  })
  afterAll(async () => {
    await loadPlugins([], { db: undefined as never, migrate: false })
    setPluginSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    sent.length = 0
    setPluginSwitch(['salon', 'quiet'], ['salon', 'quiet'])
    for (const table of [tables.notifications, tables.emailLog, tables.queueOutbox]) await test.db.delete(table)
  })

  const system: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'System' }
  function ctx(actor: Actor | null = null): ServiceContext {
    return { db: test.db, actor, via: actor ? 'admin' : 'api', vault, mail: { send: async (message: OutgoingEmail) => void sent.push(message) } } as ServiceContext
  }
  const salonCtx = () => asPlugin(ctx(), 'salon')
  const reminder = (to = 'ann@example.org') => ({ to: { email: to }, subject: 'Je afspraak morgen', text: 'Tot morgen om 10:00.' })

  it('sends at once, or keeps it for its time, moves it by its key, and sends it once when due', async () => {
    await notify(salonCtx(), { ...reminder(), subject: 'Nu' })
    expect(sent.map(message => message.subject)).toEqual(['Nu'])
    const at = new Date(Date.now() + 24 * hour)
    await notify(salonCtx(), reminder(), { key: 'reminder:a1', at })
    await notify(salonCtx(), reminder('bob@example.org'), { key: 'reminder:b2', at: new Date(Date.now() + 48 * hour) })
    // The same key again moves it: one row, at the new time.
    await notify(salonCtx(), reminder(), { key: 'reminder:a1', at: new Date(at.getTime() + hour) })
    expect((await scheduledNotifications(test.db, 'salon')).map(row => [row.key, row.sendAt.getTime()])).toEqual([['reminder:a1', at.getTime() + hour], ['reminder:b2', expect.any(Number)]])
    // Not due yet: nothing goes. Due: it goes once, even when two workers look at the same moment.
    expect(await sendDueNotifications(ctx(system), at)).toEqual({ sent: 0, skipped: 0, failed: 0 })
    const later = new Date(at.getTime() + 2 * hour)
    const runs = await Promise.all([sendDueNotifications(ctx(system), later), sendDueNotifications(ctx(system), later)])
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(1)
    expect(sent.at(-1)).toMatchObject({ to: ['ann@example.org'], subject: 'Je afspraak morgen', text: 'Tot morgen om 10:00.' })
    const [row] = await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:a1'))
    expect(row).toMatchObject({ status: 'sent', sentAt: later })
    await expect(sendDueNotifications(ctx())).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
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
    expect(await scheduledNotifications(test.db, 'salon')).toEqual([])
    await notify(salonCtx(), reminder(), { key: 'reminder:e5', at })
    setPluginSwitch(['salon', 'quiet'], ['quiet'])
    expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(sent).toEqual([])
    expect((await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:e5')))[0]).toMatchObject({ status: 'skipped', error: 'The plugin is off' })
  })

  it('skips a planned message to a blocked address, with the error suppressed (decision 0010 point 29)', async () => {
    const at = new Date(Date.now() + hour)
    await notify(salonCtx(), reminder('blocked@example.org'), { key: 'reminder:z9', at })
    await recordSuppression(test.db, { kind: 'complaint', address: 'blocked@example.org', source: 'brevo' })
    expect(await sendDueNotifications(ctx(system), new Date(at.getTime() + 1000))).toEqual({ sent: 0, skipped: 1, failed: 0 })
    expect(sent).toEqual([])
    expect((await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:z9')))[0]).toMatchObject({ status: 'skipped', error: 'suppressed' })
  })

  it('waits on the queue with its time and key, moved and called off with it, and is sent by its job when due (decision 0003 point 8)', async () => {
    const jobs = async () => (await test.db.select().from(tables.queueOutbox)).filter(row => !row.finishedAt).map(row => ({ queue: row.queue, key: row.key, runAt: row.runAt }))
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
    expect((await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:f6')))[0]).toMatchObject({ status: 'sent' })
    expect(await jobs()).toEqual([])
  })

  it('skips one only when notify itself is refused, and tries again when the check fails', async () => {
    const job = { attempt: 1, last: false, signal: new AbortController().signal }
    const status = async (key: string) => (await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, key)))[0]
    await notify(salonCtx(), reminder(), { key: 'reminder:k1', at: new Date(Date.now() + hour) })
    await notify(salonCtx(), reminder(), { key: 'reminder:k2', at: new Date(Date.now() + hour) })
    try {
      // The capability's own refusal (an optional notify an admin left off): skipped, said so.
      setCapabilityCheck(async (checkCtx, capability) => {
        if (capability === 'notify') throw permissionRefused('capability.notify', 'The salon plugin does not have the notify capability (left off)', 'salon')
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
    const [row] = await test.db.select().from(tables.notifications).where(eq(tables.notifications.key, 'reminder:h8'))
    // A try claimed it and is still sending: another try neither sends it nor finishes without it (the queue tries later).
    await test.db.update(tables.notifications).set({ status: 'sending', sentAt: new Date() }).where(eq(tables.notifications.id, row!.id))
    await expect(notifyQueue.handle(ctx(system), { id: row!.id }, job)).rejects.toThrow(/being sent/)
    expect(sent).toEqual([])
    // The worker stopped while sending: long past the job's time, a later try sends it, and only then is it sent.
    await test.db.update(tables.notifications).set({ sentAt: new Date(Date.now() - 10 * 60_000) }).where(eq(tables.notifications.id, row!.id))
    await notifyQueue.handle(ctx(system), { id: row!.id }, job)
    expect(sent.map(message => message.subject)).toEqual(['Je afspraak morgen'])
    expect((await test.db.select().from(tables.notifications).where(eq(tables.notifications.id, row!.id)))[0]).toMatchObject({ status: 'sent', error: null })
  })

  it('refuses a plugin without the capability, core\'s own contexts, a planned one without a key, and odd messages', async () => {
    await expect(notify(asPlugin(ctx(), 'quiet'), reminder())).rejects.toMatchObject({ code: 'FORBIDDEN' })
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
    await expect(cancelNotification(asPlugin(ctx(), 'quiet'), 'x')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('finds and erases the notifications to a person, planned ones too, and goes with the plugin', async () => {
    await notify(salonCtx(), reminder('Ann@Example.org'), { key: 'reminder:f6', at: new Date(Date.now() + hour) })
    await notify(salonCtx(), reminder('bob@example.org'), { key: 'reminder:g7', at: new Date(Date.now() + hour) })
    const found = await findPersonalData(ctx(system), { email: 'ann@example.org' })
    expect(JSON.stringify(found)).toContain('Tot morgen om 10:00.')
    await erasePersonalData(ctx(system), { email: 'ann@example.org' })
    expect((await scheduledNotifications(test.db, 'salon')).map(row => row.recipient)).toEqual(['bob@example.org'])
    expect(await forgetNotifications(test.db, 'salon')).toBe(1)
  })
})
