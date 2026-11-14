// Users tells email which language an editor chose (registered at load, as in the API).
import { OutboundFailure } from '../../../../kernel/outbound-errors.ts'
import '../../../../features/team/server/kept-data.ts'
import { and, eq, isNull } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../../exports/tables.ts'
import { loadPlugins } from '../../../../exports/plugins.ts'
import { pluginActor, type Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { resetPermissions, setCustomRoles } from '../../../../kernel/permissions.ts'
import { definePlugin } from '../../../../kernel/plugins/define.ts'
import { setPluginSwitch } from '../../../../kernel/plugins/switch.ts'
import { refreshPluginSwitch } from '../../../../features/plugin-manager/server/plugins.ts'
import { setPluginEnabled, uninstallPlugin } from '../../../../features/plugin-manager/server/turn-off.ts'
import { clearCollections } from '../../../../features/entries/shared/index.ts'
import { createEntry, deleteEntry, publishEntry } from '../../../../features/entries/server/collections.ts'
import { purgeEntry } from '../../../../features/entries/server/trash.ts'
import type { PluginFormSubmission } from '../../../../features/forms/shared/forms.ts'
import { runQueuedJobs } from '../../../../features/queue/server/index.ts'
import { connectFormPlugin, disconnectFormPlugin, formDeliveries, FORM_DELIVERY_RETRIES, listFormPlugins, resendFormSubmission, SUBMISSION_HANDLER_TIMEOUT_MS } from '../../../../features/forms/server/deliveries.ts'
import { listFormSubmissions, submitForm } from '../../../../features/forms/server/forms.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

/*
 * Form submissions for plugins (decision 0010): a plugin with `forms.onSubmission` receives the submissions of the
 * forms an admin connected to it, after they are stored, as the plugin's own actor; a handler that fails loses
 * nothing, its error goes to the error log, and the submission can be sent again.
 */

/** What each plugin's handler received, and as whom. */
const received: { plugin: string, actor: Actor | null, ctxPlugin: string | undefined, submission: PluginFormSubmission }[] = []
let failing = false
/** While set, the leads handler waits for it before it answers (one that never settles: a handler that hangs). */
let hold: Promise<void> | null = null
/** While true, the leads handler meets its CRM's open breaker (decision 0019 point 13). */
let breakerOpen = false
/** Called each time the leads handler starts. */
let started: () => void = () => {}
const leads = definePlugin({
  name: 'leads',
  version: '1.0.0',
  description: 'Test only',
  forms: { onSubmission: async (ctx, submission) => {
    started()
    if (hold) await hold
    if (failing) throw new Error('The CRM is down')
    if (breakerOpen) throw new Error('The CRM could not be called', { cause: new OutboundFailure('open', 'crm.example.com', 'open', Date.now() + 30_000) })
    received.push({ plugin: 'leads', actor: ctx.actor, ctxPlugin: ctx.plugin, submission })
  } }
})
const mailer = definePlugin({
  name: 'mailer',
  version: '1.0.0',
  description: 'Test only',
  forms: { onSubmission: async (ctx, submission) => {
    received.push({ plugin: 'mailer', actor: ctx.actor, ctxPlugin: ctx.plugin, submission })
  } }
})
/** Without `forms`: it cannot receive submissions. */
const quiet = definePlugin({ name: 'quiet', version: '1.0.0', description: 'Test only' })

describe.skipIf(!TEST_DATABASE_URL)('form submissions for plugins (decision 0010)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    await loadPlugins([leads, mailer, quiet], { db: undefined as never, migrate: false })
    test = await createTestDatabase()
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [] }, defaultSeo: { titleTemplate: '%s' } } as never
    })
  })
  afterAll(async () => {
    await loadPlugins([], { db: undefined as never, migrate: false })
    setPluginSwitch([], [])
    clearCollections()
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    received.length = 0
    failing = false
    hold = null
    started = () => {}
    setPluginSwitch(['leads', 'mailer', 'quiet'], ['leads', 'mailer', 'quiet'])
    await test.db.delete(tables.formSubmissions)
    await test.db.delete(tables.formPluginConnections)
    await test.db.delete(tables.auditLog)
    await test.db.delete(tables.errorLog)
    await test.db.delete(tables.plugins)
  })

  const admin: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'Ann' }
  const ctx = (actor: Actor | null = admin): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: actor ? 'admin' : 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    mail: { send: async () => {} }
  })

  /** A published form with a name and an address. */
  async function form(title = 'Offerte') {
    const entry = await createEntry(ctx(), 'forms', { data: {
      title,
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
      submitLabel: 'Versturen',
      successMessage: 'Dank je!'
    } })
    await publishEntry(ctx(), 'forms', entry.id, {})
    return entry.id
  }
  /** The last try of a delivery: one that fails then is failed. */
  const LAST_TRY = FORM_DELIVERY_RETRIES + 1
  /**
   * A visitor's submission, and the deliveries it queued, run as the worker would: as their last try unless `attempt`
   * says otherwise, so a failure is final.
   */
  const submit = async (id: string, name = 'Ann', attempt = LAST_TRY) => {
    const answer = await submitForm(ctx(null), id, { values: { f0: name, f1: 'ann@example.org' }, elapsedMs: 9000 }, { ip: null })
    await runQueuedJobs(ctx(), attempt)
    return answer
  }
  const audit = async (action: string) => (await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, action)))
  const deliveries = async () => (await test.db.select().from(tables.formSubmissionDeliveries)).map(row => ({ plugin: row.plugin, status: row.status, attempts: row.attempts }))

  it('sends a plugin nothing of a form that is not connected to it', async () => {
    const id = await form()
    await submit(id)
    expect(received).toEqual([])
    expect(await deliveries()).toEqual([])
    expect(await test.db.select().from(tables.formSubmissions)).toHaveLength(1)
  })

  it('sends each submission of a connected form once, as the plugin itself, with its fields', async () => {
    const id = await form()
    const other = await form('Nieuwsbrief')
    expect(await connectFormPlugin(ctx(), id, { plugin: 'leads' })).toMatchObject({ connected: [{ plugin: 'leads', on: true }], available: ['mailer'] })
    // Connecting is audited: it is the consent for this form.
    expect(await audit('forms.connect')).toMatchObject([{ targetId: id, actorName: 'Ann', meta: { plugin: 'leads' } }])
    // Connecting again changes nothing.
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    expect(await audit('forms.connect')).toHaveLength(1)

    await submit(id)
    await submit(other)
    expect(received).toHaveLength(1)
    const [{ actor, ctxPlugin, submission }] = received as [typeof received[number]]
    expect(actor).toEqual(pluginActor('leads'))
    expect(ctxPlugin).toBe('leads')
    const [row] = await test.db.select().from(tables.formSubmissions).where(eq(tables.formSubmissions.formId, id))
    expect(submission).toEqual({
      id: row!.id,
      formId: id,
      formTitle: 'Offerte',
      fields: [{ id: 'f0', label: 'Naam', value: 'Ann' }, { id: 'f1', label: 'E-mail', value: 'ann@example.org' }],
      pageId: null,
      consent: null,
      createdAt: expect.any(String)
    })
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 1 }])
    // The submissions screen shows it.
    expect((await listFormSubmissions(ctx(), id, {})).items[0]!.deliveries).toEqual([{ plugin: 'leads', status: 'delivered', at: expect.any(String) }])
  })

  it('keeps the submission when the handler fails, logs the error, and sends it again when asked (audited)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    expect(await submit(id)).toEqual({ ok: true })
    const [row] = await test.db.select().from(tables.formSubmissions)
    expect(row).toBeDefined()
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'failed', attempts: 1 }])
    expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'hook', plugin: 'leads', scope: 'forms.onSubmission', message: 'The CRM is down' }])
    expect((await listFormSubmissions(ctx(), id, {})).items[0]!.deliveries).toMatchObject([{ plugin: 'leads', status: 'failed' }])

    // Still failing: told so, and audited as such.
    expect(await resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).toEqual({ delivered: false })
    failing = false
    expect(await resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).toEqual({ delivered: true })
    expect(received.map(entry => [entry.submission.id, entry.actor?.name])).toEqual([[row!.id, 'plugin:leads']])
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 3 }])
    expect((await audit('forms.resend')).map(entry => [entry.targetId, entry.actorName, entry.meta])).toEqual(expect.arrayContaining([
      [row!.id, 'Ann', { plugin: 'leads', delivered: false }],
      [row!.id, 'Ann', { plugin: 'leads', delivered: true }]
    ]))
    vi.restoreAllMocks()
  })

  it('stops sending once the plugin is disconnected, and sends nothing while it is off', async () => {
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await connectFormPlugin(ctx(), id, { plugin: 'mailer' })
    // Off: it receives nothing, and the submission can be sent again once it is on.
    setPluginSwitch(['leads', 'mailer', 'quiet'], ['mailer', 'quiet'])
    await submit(id, 'Bob')
    expect(received.map(entry => entry.plugin)).toEqual(['mailer'])
    expect((await listFormPlugins(ctx(), id)).connected).toMatchObject([{ plugin: 'leads', on: false }, { plugin: 'mailer', on: true }])
    expect(await deliveries()).toEqual(expect.arrayContaining([{ plugin: 'leads', status: 'failed', attempts: 1 }, { plugin: 'mailer', status: 'delivered', attempts: 1 }]))
    setPluginSwitch(['leads', 'mailer', 'quiet'], ['leads', 'mailer', 'quiet'])
    const [row] = await test.db.select().from(tables.formSubmissions)
    expect(await resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).toEqual({ delivered: true })

    received.length = 0
    expect(await disconnectFormPlugin(ctx(), id, 'leads')).toMatchObject({ connected: [{ plugin: 'mailer' }], available: ['leads'] })
    expect(await audit('forms.disconnect')).toMatchObject([{ targetId: id, meta: { plugin: 'leads' } }])
    await submit(id, 'Cas')
    expect(received.map(entry => entry.plugin)).toEqual(['mailer'])
    // Nothing to send again to a plugin that is no longer connected.
    const cas = (await test.db.select().from(tables.formSubmissions)).find(entry => entry.answers[0]!.value === 'Cas')!
    await expect(resendFormSubmission(ctx(), id, cas.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(disconnectFormPlugin(ctx(), id, 'leads')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('sends nothing more to a plugin disconnected while a delivery waits for its next try, and forgets that delivery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    await submit(id, 'Ann', 1)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'queued', attempts: 1 }])
    // The admin withdraws the form's consent: what waits for a retry goes too, so the visitor's answers never reach it.
    await disconnectFormPlugin(ctx(), id, 'leads')
    expect(await deliveries()).toEqual([])
    failing = false
    await runQueuedJobs(ctx(), 2)
    expect(received).toEqual([])
    expect(await test.db.select().from(tables.queueOutbox).where(isNull(tables.queueOutbox.finishedAt))).toEqual([])
    vi.restoreAllMocks()
  })

  it('never hands a plugin a delivery once it is disconnected, even one claimed back from a cut-off try', async () => {
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await submitForm(ctx(null), id, { values: { f0: 'Ann', f1: 'ann@example.org' }, elapsedMs: 9000 }, { ip: null })
    const [row] = await test.db.select().from(tables.formSubmissions)
    // The connection went while the job was already on its way (a race with the disconnect's delete).
    await test.db.delete(tables.formPluginConnections)
    await formDeliveries.handle(ctx(), { submissionId: row!.id, plugin: 'leads' }, { attempt: 1, last: true, signal: new AbortController().signal })
    expect(received).toEqual([])
  })

  it('shows a Send again that was cut off as failed, so it can be sent again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    await submit(id, 'Ann')
    // A Send again claimed it and the API stopped while the handler ran: no job is behind it.
    await test.db.update(tables.formSubmissionDeliveries).set({ status: 'sending', at: new Date(Date.now() - 10 * 60_000) })
    expect((await listFormSubmissions(ctx(), id, {})).items[0]!.deliveries).toMatchObject([{ plugin: 'leads', status: 'failed' }])
    failing = false
    const [row] = await test.db.select().from(tables.formSubmissions)
    expect(await resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).toEqual({ delivered: true })
    vi.restoreAllMocks()
  })

  it('tries a queued delivery again later when it finds it still being sent, rather than finishing without it', async () => {
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await submitForm(ctx(null), id, { values: { f0: 'Ann', f1: 'ann@example.org' }, elapsedMs: 9000 }, { ip: null })
    const [row] = await test.db.select().from(tables.formSubmissions)
    await test.db.update(tables.formSubmissionDeliveries).set({ status: 'sending', at: new Date() })
    await expect(formDeliveries.handle(ctx(), { submissionId: row!.id, plugin: 'leads' }, { attempt: 1, last: false, signal: new AbortController().signal })).rejects.toThrow(/being sent/)
    expect(received).toEqual([])
  })

  it('tries a failing delivery again by itself, and calls it failed only after its last try', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    // The first try fails: it waits for the next, with nothing in the error log yet.
    await submit(id, 'Ann', 1)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'queued', attempts: 1 }])
    expect((await listFormSubmissions(ctx(), id, {})).items[0]!.deliveries).toMatchObject([{ plugin: 'leads', status: 'queued' }])
    expect(await test.db.select().from(tables.errorLog)).toEqual([])
    expect(await test.db.select().from(tables.queueOutbox).where(isNull(tables.queueOutbox.finishedAt))).toHaveLength(1)
    // Not something to send again while it waits.
    const [row] = await test.db.select().from(tables.formSubmissions)
    await expect(resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'CONFLICT', message: 'The submission waits for its next try' })
    // The second goes through: delivered, the job done.
    failing = false
    await runQueuedJobs(ctx(), 2)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 2 }])
    expect(await test.db.select().from(tables.queueOutbox).where(isNull(tables.queueOutbox.finishedAt))).toEqual([])
    // It reached the plugin once.
    expect(received).toHaveLength(1)

    // Another that fails every time: failed on its last try, its error logged once.
    failing = true
    await submit(id, 'Bob', 1)
    for (let attempt = 2; attempt <= LAST_TRY; attempt++) await runQueuedJobs(ctx(), attempt)
    expect((await deliveries()).filter(entry => entry.status !== 'delivered')).toEqual([{ plugin: 'leads', status: 'failed', attempts: LAST_TRY }])
    expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'hook', plugin: 'leads', scope: 'forms.onSubmission', message: 'The CRM is down' }])
    expect(await test.db.select().from(tables.queueOutbox).where(isNull(tables.queueOutbox.finishedAt))).toEqual([])
    expect(FORM_DELIVERY_RETRIES).toBe(4)
  })

  it('leaves a delivery waiting, its try not counted and nothing logged, while the plugin meets an open breaker (decision 0019 point 13)', async () => {
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    breakerOpen = true
    try {
      // Even on what would be its last try: the try does not count, so it is not given up.
      await submit(id, 'Ann', LAST_TRY)
      expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'queued', attempts: 0 }])
      expect(await test.db.select().from(tables.errorLog)).toEqual([])
      expect(await test.db.select().from(tables.queueOutbox).where(isNull(tables.queueOutbox.finishedAt))).toHaveLength(1)
    } finally {
      breakerOpen = false
    }
    await runQueuedJobs(ctx(), 1)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 1 }])
  })

  it('answers the visitor before any plugin, and records a handler that never answers as failed after its timeout', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      hold = new Promise(() => {})
      const reached = new Promise<void>((resolve) => {
        started = resolve
      })
      // The visitor gets their answer before any plugin runs: the delivery waits for the worker.
      expect(await submitForm(ctx(null), id, { values: { f0: 'Ann', f1: 'ann@example.org' }, elapsedMs: 9000 }, { ip: null })).toEqual({ ok: true })
      expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'queued', attempts: 0 }])
      // Its last try, the handler still busy (waiting on the real clock).
      const running = runQueuedJobs(ctx(), LAST_TRY)
      await reached
      expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'sending', attempts: 1 }])
      expect((await listFormSubmissions(ctx(), id, {})).items[0]!.deliveries).toMatchObject([{ plugin: 'leads', status: 'sending' }])
      await vi.advanceTimersByTimeAsync(SUBMISSION_HANDLER_TIMEOUT_MS)
      await running
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
    expect(SUBMISSION_HANDLER_TIMEOUT_MS).toBe(10_000)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'failed', attempts: 1 }])
    expect(await test.db.select().from(tables.errorLog)).toMatchObject([{ source: 'hook', plugin: 'leads', scope: 'forms.onSubmission', message: 'The plugin did not answer within 10 seconds' }])
    expect(received).toEqual([])
  })

  it('sends again only what failed: never one sent before the plugin was connected, never one it received', async () => {
    const id = await form()
    await submit(id, 'Before')
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await submit(id, 'After')
    const rows = await test.db.select().from(tables.formSubmissions)
    const before = rows.find(row => row.answers[0]!.value === 'Before')!
    const after = rows.find(row => row.answers[0]!.value === 'After')!
    // Nothing was sent of it, so there is nothing to send again: the connection is no consent for older submissions.
    await expect(resendFormSubmission(ctx(), id, before.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // Received already: sending it again would give the plugin it twice.
    await expect(resendFormSubmission(ctx(), id, after.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(received.map(entry => entry.submission.id)).toEqual([after.id])
    expect(await audit('forms.resend')).toEqual([])
  })

  it('delivers once when two people send a failed submission again at the same time', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    await submit(id)
    failing = false
    const [row] = await test.db.select().from(tables.formSubmissions)
    // The first resend holds the delivery while its handler runs; the second finds it taken.
    let release: () => void = () => {}
    hold = new Promise((resolve) => {
      release = resolve
    })
    const reached = new Promise<void>((resolve) => {
      started = resolve
    })
    const first = resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })
    await reached
    await expect(resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'CONFLICT' })
    release()
    expect(await first).toEqual({ delivered: true })
    hold = null
    // Once delivered, neither of two more gets through.
    const both = await Promise.allSettled([
      resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' }),
      resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })
    ])
    expect(both.map(result => result.status)).toEqual(['rejected', 'rejected'])
    expect(received).toHaveLength(1)
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 2 }])
    vi.restoreAllMocks()
  })

  it('delivers once when two resends of a failed submission race, without waiting on each other', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    await submit(id)
    failing = false
    const [row] = await test.db.select().from(tables.formSubmissions)
    const both = await Promise.allSettled([
      resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' }),
      resendFormSubmission(ctx(), id, row!.id, { plugin: 'leads' })
    ])
    expect(both.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(both.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'CONFLICT' } })
    expect(received).toHaveLength(1)
    vi.restoreAllMocks()
  })

  it('forgets a plugin’s connections when it is uninstalled: installed and switched on again, it receives nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await connectFormPlugin(ctx(), id, { plugin: 'mailer' })
    // A submission it failed on, and one it received: what it was sent stays on record, what failed goes with it.
    failing = true
    await submit(id, 'Failed')
    failing = false
    await submit(id, 'Received')
    received.length = 0
    await test.db.insert(tables.plugins).values([{ name: 'leads', enabled: false }, { name: 'mailer', enabled: true }, { name: 'quiet', enabled: true }])
    await refreshPluginSwitch(test.db)
    expect(await uninstallPlugin(ctx(), 'leads', { confirm: 'leads' })).toMatchObject({ plugin: 'leads' })
    expect(await test.db.select({ plugin: tables.formPluginConnections.plugin }).from(tables.formPluginConnections)).toEqual([{ plugin: 'mailer' }])
    expect((await deliveries()).filter(entry => entry.plugin === 'leads')).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 1 }])
    // Recorded in the uninstall's audit entry.
    expect(await audit('plugins.uninstall')).toMatchObject([{ targetId: 'leads', meta: { formConnections: 1, failedDeliveries: 1 } }])

    // Installed (still in the catalog) and switched on again: it starts fresh, connected to no form.
    await setPluginEnabled(ctx(), 'leads', { enabled: true })
    await refreshPluginSwitch(test.db)
    expect(await listFormPlugins(ctx(), id)).toMatchObject({ connected: [{ plugin: 'mailer' }], available: ['leads'] })
    await submit(id, 'Later')
    expect(received.map(entry => entry.plugin)).toEqual(['mailer'])
    expect((await deliveries()).filter(entry => entry.plugin === 'leads')).toHaveLength(1)
    const failed = (await test.db.select().from(tables.formSubmissions)).find(row => row.answers[0]!.value === 'Failed')!
    await expect(resendFormSubmission(ctx(), id, failed.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    vi.restoreAllMocks()
  })

  it('leaves connecting, disconnecting and sending again to admins, not to editors who may change forms', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    failing = true
    await submit(id)
    failing = false
    const [row] = await test.db.select().from(tables.formSubmissions)
    setCustomRoles([{ key: 'forms-all', actions: ['collections.forms.read', 'collections.forms.update', 'collections.forms.delete'] }])
    try {
      const editors: Actor[] = [
        { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' },
        { id: '22222222-2222-4222-8222-222222222222', role: 'editor', name: 'Fien', customRole: 'forms-all' }
      ]
      for (const editor of editors) {
        // They see which plugins receive the form's submissions, and change nothing about it.
        expect((await listFormPlugins(ctx(editor), id)).connected).toMatchObject([{ plugin: 'leads' }])
        await expect(connectFormPlugin(ctx(editor), id, { plugin: 'mailer' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(disconnectFormPlugin(ctx(editor), id, 'leads')).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(resendFormSubmission(ctx(editor), id, row!.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
    } finally {
      setCustomRoles([])
      vi.restoreAllMocks()
    }
    expect(received).toEqual([])
    expect((await listFormPlugins(ctx(), id)).connected).toMatchObject([{ plugin: 'leads' }])
  })

  it('connects only a plugin that can receive submissions, only by an admin, never a plugin itself', async () => {
    const id = await form()
    await expect(connectFormPlugin(ctx(), id, { plugin: 'quiet' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(connectFormPlugin(ctx(), id, { plugin: 'nobody' })).rejects.toMatchObject({ code: 'VALIDATION' })
    expect((await listFormPlugins(ctx(), id)).available).toEqual(['leads', 'mailer'])
    await expect(connectFormPlugin(ctx(), '11111111-1111-4111-8111-111111111111', { plugin: 'leads' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // A plugin acting as itself never reaches the forms: not to connect itself, not to read the list.
    await expect(connectFormPlugin(ctx(pluginActor('leads')), id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listFormPlugins(ctx(pluginActor('leads')), id)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Someone who may only read the submissions sees the plugins and cannot connect or send again.
    setCustomRoles([{ key: 'inbox', actions: ['collections.forms.read'] }])
    try {
      const reader: Actor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed', customRole: 'inbox' }
      expect((await listFormPlugins(ctx(reader), id)).connected).toEqual([])
      await expect(connectFormPlugin(ctx(reader), id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await connectFormPlugin(ctx(), id, { plugin: 'leads' })
      await submit(id)
      const [row] = await test.db.select().from(tables.formSubmissions)
      await expect(resendFormSubmission(ctx(reader), id, row!.id, { plugin: 'leads' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(disconnectFormPlugin(ctx(reader), id, 'leads')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
  })

  it('forgets the connections with the form once it is deleted forever, and the deliveries with the submission', async () => {
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await submit(id)
    await test.db.delete(tables.formSubmissions)
    expect(await deliveries()).toEqual([])
    // In the trash it keeps them, so a restored form is connected as it was (decision 0005 point 14).
    await deleteEntry(ctx(), 'forms', id)
    expect(await test.db.select().from(tables.formPluginConnections).where(and(eq(tables.formPluginConnections.formId, id)))).toHaveLength(1)
    await purgeEntry(ctx(), 'forms', id)
    expect(await test.db.select().from(tables.formPluginConnections).where(and(eq(tables.formPluginConnections.formId, id)))).toEqual([])
  })

  it('lets a try that was cut off and finished late change nothing once its delivery was claimed again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await form()
    await connectFormPlugin(ctx(), id, { plugin: 'leads' })
    await submitForm(ctx(null), id, { values: { f0: 'Ann', f1: 'ann@example.org' }, elapsedMs: 9000 }, { ip: null })
    const [row] = await test.db.select().from(tables.formSubmissions)
    const job = { submissionId: row!.id, plugin: 'leads' }
    // The first try hangs in the handler, and fails when it finally answers.
    let release: () => void = () => {}
    hold = new Promise((resolve) => {
      release = resolve
    })
    const reached = new Promise<void>((resolve) => {
      started = resolve
    })
    failing = true
    const first = formDeliveries.handle(ctx(), job, { attempt: 1, last: true, signal: new AbortController().signal })
    await reached
    // Its claim ran out; the queue gives the job again, and the second try delivers.
    await test.db.update(tables.formSubmissionDeliveries).set({ at: new Date(Date.now() - 10 * 60_000) })
    hold = null
    failing = false
    await formDeliveries.handle(ctx(), job, { attempt: 2, last: true, signal: new AbortController().signal })
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 2 }])
    failing = true
    release()
    await first
    expect(await deliveries()).toEqual([{ plugin: 'leads', status: 'delivered', attempts: 2 }])
    vi.restoreAllMocks()
  })
})
