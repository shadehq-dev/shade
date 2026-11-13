import { openBreakerIn } from '../../../kernel/breaker.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { and, asc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { asPlugin, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { settleDelivery } from '../../../kernel/deliveries.ts'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { entryBriefs } from '../../entries/server/index.ts'
import { recordError } from '../../errors/server/index.ts'
import { defineQueue, enqueue } from '../../queue/server/index.ts'
import { FormPluginInput, type FormPlugins, type FormSubmission, type PluginFormSubmission } from '../shared/forms.ts'
import { formPluginConnections, formSubmissionDeliveries, formSubmissions } from './forms.sql.ts'
import { log } from '../../../kernel/log.ts'

/*
 * Form submissions for plugins (decision 0010). Forms are made by admins at runtime, so a plugin cannot ask for one
 * in its manifest: a plugin that can receive submissions (`forms.onSubmission`, the `formSubmissions` ability on its
 * install consent) gets the submissions of the forms an admin connects to it on the Form submissions screen, which is
 * the consent per form. Connecting, disconnecting and sending again are for admins (`plugins.manage`): where visitors'
 * personal data goes is decided by whoever decides which plugins run. Plugins never get `collections.forms.*`.
 *
 * Each delivery is a job of the `forms.deliver` queue (decision 0010 point 19), written with the submission
 * (`queueDeliveries`, in its transaction) and run on the worker container role, as the plugin's own actor, for at most
 * `SUBMISSION_HANDLER_TIMEOUT_MS` a try. A try that fails waits (`queued`) and is tried again, five tries about 1, 2, 4
 * and 8 minutes apart; only the last failure is `failed`, its error in the error log, and
 * the Form submissions screen offers to send it again. A submission is never lost: the visitor has their answer
 * before any plugin runs.
 */

/** What a plugin's `forms.onSubmission` is. */
export type FormSubmissionHandler = (ctx: ServiceContext, submission: PluginFormSubmission) => Promise<void>

/** How long a plugin's handler may take for one try before the try counts as failed. */
export const SUBMISSION_HANDLER_TIMEOUT_MS = 10_000
/** Tries after the first, and the first retry's wait (then 2, 4 and 8 minutes): about 15 minutes in all. */
export const FORM_DELIVERY_RETRIES = 4
export const FORM_DELIVERY_BACKOFF_MS = 60_000
/**
 * A delivery still `sending` after this long was cut off (the process stopped while the handler ran): the queue gives
 * its job again, and Send again may claim it. Well beyond the handler's timeout, so a try under way never runs twice.
 */
const SENDING_GIVES_UP_MS = SUBMISSION_HANDLER_TIMEOUT_MS + 50_000

const handlers = new Map<string, FormSubmissionHandler>()

/** Registers a plugin's submission handler (the forms feature part does this from `forms.onSubmission`). */
export function registerSubmissionHandler(plugin: string, handler: FormSubmissionHandler): void {
  if (handlers.has(plugin)) throw new Error(`Form submissions of "${plugin}" already have a handler`)
  handlers.set(plugin, handler)
}

/** Forgets a plugin's handler (the feature part's reset before the catalog loads again). */
export function unregisterSubmissionHandler(plugin: string): void {
  handlers.delete(plugin)
}

/** The form's id, or NOT_FOUND when there is no such form. */
async function formKey(ctx: ServiceContext, formId: string): Promise<string> {
  const key = normalizeUuid(formId)
  const [form] = key ? await entryBriefs(ctx.db, 'forms', [key]) : []
  if (!form) throw notFound({ key: 'forms.errors.notFound' }, 'Form not found')
  return form.id
}

/**
 * The plugins connected to a form and those that could be. Permission `collections.forms.read`: whoever reads the
 * submissions sees where they go; only admins change it.
 */
export async function listFormPlugins(ctx: ServiceContext, formId: string): Promise<FormPlugins> {
  assertCan(ctx.actor, 'collections.forms.read')
  const key = await formKey(ctx, formId)
  const rows = await ctx.db.select().from(formPluginConnections).where(eq(formPluginConnections.formId, key)).orderBy(asc(formPluginConnections.plugin))
  const connected = new Set(rows.map(row => row.plugin))
  return {
    connected: rows.map(row => ({ plugin: row.plugin, on: handlers.has(row.plugin) && isPluginOn(row.plugin), connectedAt: toIso(row.connectedAt) })),
    available: [...handlers.keys()].filter(plugin => !connected.has(plugin) && isPluginOn(plugin)).sort()
  }
}

/**
 * Connects a plugin to a form: from now on it receives the form's submissions. Permission `plugins.manage` (admins
 * only, decision 0010): it sends visitors' personal data to a plugin, which is the admins' to decide, as installing
 * the plugin was; an editor who may change forms may not. VALIDATION for a plugin that cannot receive submissions (no
 * `forms.onSubmission`, or not loaded); NOT_FOUND for an unknown form. Connecting again changes nothing. Audited
 * (`forms.connect`).
 */
export async function connectFormPlugin(ctx: ServiceContext, formId: string, input: z.input<typeof FormPluginInput>): Promise<FormPlugins> {
  assertCan(ctx.actor, 'plugins.manage')
  const { plugin } = parseInput(FormPluginInput, input)
  const key = await formKey(ctx, formId)
  if (!handlers.has(plugin)) throw validation(`The plugin "${plugin}" cannot receive form submissions`, [{ path: 'plugin', message: 'Cannot receive form submissions', key: 'forms.errors.cannotReceive' }])
  await ctx.db.transaction(async (tx) => {
    const [added] = await tx.insert(formPluginConnections).values({ formId: key, plugin }).onConflictDoNothing().returning()
    if (added) await recordAudit(tx, ctx, { action: 'forms.connect', targetType: 'form', targetId: key, summary: `Connected the plugin ${plugin} to a form: it receives its submissions`, meta: { plugin } })
  })
  return listFormPlugins(ctx, key)
}

/**
 * Disconnects a plugin from a form: it receives none of its submissions any more, not even those waiting for a next
 * try or a closed breaker, whose deliveries go with the connection (the consent is withdrawn). What it did receive stays
 * on the submissions' record. Permission `plugins.manage`, as connecting. NOT_FOUND when it is not connected. Audited
 * (`forms.disconnect`).
 */
export async function disconnectFormPlugin(ctx: ServiceContext, formId: string, plugin: string): Promise<FormPlugins> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = await formKey(ctx, formId)
  await ctx.db.transaction(async (tx) => {
    const [removed] = await tx.delete(formPluginConnections).where(and(eq(formPluginConnections.formId, key), eq(formPluginConnections.plugin, plugin))).returning()
    if (!removed) throw notFound({ key: 'forms.errors.notConnected' }, 'The plugin is not connected to this form')
    await tx.delete(formSubmissionDeliveries).where(and(
      eq(formSubmissionDeliveries.plugin, plugin),
      ne(formSubmissionDeliveries.status, 'delivered'),
      inArray(formSubmissionDeliveries.submissionId, tx.select({ id: formSubmissions.id }).from(formSubmissions).where(eq(formSubmissions.formId, key)))
    ))
    await recordAudit(tx, ctx, { action: 'forms.disconnect', targetType: 'form', targetId: key, summary: `Disconnected the plugin ${plugin} from a form`, meta: { plugin } })
  })
  return listFormPlugins(ctx, key)
}

/**
 * Forgets what connects a plugin to the forms, when it is uninstalled (`uninstallPlugin`, in its transaction): its
 * connections, so installed again it receives nothing until an admin connects it again, and its deliveries that did
 * not get through, so nothing of before is sent to it again. What it did receive stays on the submissions' record.
 * How many of each were removed, for the uninstall's audit entry.
 */
export async function forgetFormPlugin(tx: DbOrTx, plugin: string): Promise<{ formConnections: number, failedDeliveries: number }> {
  const connections = await tx.delete(formPluginConnections).where(eq(formPluginConnections.plugin, plugin)).returning({ formId: formPluginConnections.formId })
  const failed = await tx.delete(formSubmissionDeliveries)
    .where(and(eq(formSubmissionDeliveries.plugin, plugin), ne(formSubmissionDeliveries.status, 'delivered')))
    .returning({ submissionId: formSubmissionDeliveries.submissionId })
  return { formConnections: connections.length, failedDeliveries: failed.length }
}

/** A stored submission as a plugin receives it. */
function toPluginSubmission(row: typeof formSubmissions.$inferSelect, formTitle: string): PluginFormSubmission {
  return {
    id: row.id,
    formId: row.formId,
    formTitle,
    fields: row.answers.map(answer => ({ id: answer.id, label: answer.label, value: answer.value })),
    pageId: row.pageId,
    consent: row.consent ?? null,
    createdAt: toIso(row.createdAt)
  }
}

/** The plugin's handler, given at most `SUBMISSION_HANDLER_TIMEOUT_MS`: rejects when it throws or takes longer. */
async function runHandler(handler: FormSubmissionHandler, ctx: ServiceContext, submission: PluginFormSubmission): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const running = Promise.resolve().then(() => handler(ctx, submission))
  // A handler that fails after its time is up has already been recorded as failed.
  running.catch(() => {})
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The plugin did not answer within ${SUBMISSION_HANDLER_TIMEOUT_MS / 1000} seconds`)), SUBMISSION_HANDLER_TIMEOUT_MS)
  })
  try {
    await Promise.race([running, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * One try of sending a submission to a plugin whose delivery is claimed (`sending`), as the plugin itself, recording
 * how it went: `delivered`; after a failure `queued` for the next try, or `failed` on the last (`final`), its error then
 * in the error log (`hook`, scope `forms.onSubmission`). A plugin that is off or not loaded receives nothing: a failed
 * try. True when delivered. From the queue (`queued`), a handler that met an outside service's open breaker (decision
 * 0019 point 13.8) leaves the delivery `queued` with its try not counted, and its error is thrown for the queue to wait;
 * otherwise it never throws.
 */
async function deliver(ctx: ServiceContext, plugin: string, submission: PluginFormSubmission, final: boolean, attempts: number, queued: boolean): Promise<boolean> {
  const handler = handlers.get(plugin)
  let delivered = false
  let failure: unknown = null
  if (handler && isPluginOn(plugin)) {
    try {
      await runHandler(handler, asPlugin(ctx, plugin), submission)
      delivered = true
    } catch (error) {
      const open = queued ? openBreakerIn(error) : null
      if (open) {
        await ctx.db.update(formSubmissionDeliveries).set({ status: 'queued', attempts: attempts - 1 })
          .where(and(eq(formSubmissionDeliveries.submissionId, submission.id), eq(formSubmissionDeliveries.plugin, plugin), eq(formSubmissionDeliveries.status, 'sending'), eq(formSubmissionDeliveries.attempts, attempts)))
        throw open
      }
      failure = error
      log.error(`the ${plugin} plugin could not receive submission ${submission.id}${final ? '' : ': it is tried again'}`, { error })
    }
  }
  if (failure !== null && final) await recordError(ctx, { source: 'hook', plugin, scope: 'forms.onSubmission', error: failure }).catch(() => null)
  try {
    // Only while the delivery is still in this try's claim (`attempts` is the claim's count): a try cut off and claimed again changes nothing.
    await settleDelivery(ctx.db, formSubmissionDeliveries, and(eq(formSubmissionDeliveries.submissionId, submission.id), eq(formSubmissionDeliveries.plugin, plugin)),
      { status: delivered ? 'delivered' : final ? 'failed' : 'queued', at: new Date() }, { attempts })
  } catch (error) {
    log.error(`could not record the delivery of submission ${submission.id} to ${plugin}`, { error })
  }
  return delivered
}

/** Claims a delivery for a try: waiting (`queued`), or cut off while `sending`; counts the try. Null when it isn't. */
async function claimDelivery(db: DbOrTx, submissionId: string, plugin: string, from: readonly ('queued' | 'failed')[]) {
  const [claimed] = await db.update(formSubmissionDeliveries)
    .set({ status: 'sending', attempts: sql`${formSubmissionDeliveries.attempts} + 1`, at: new Date() })
    .where(and(eq(formSubmissionDeliveries.submissionId, submissionId), eq(formSubmissionDeliveries.plugin, plugin), or(
      inArray(formSubmissionDeliveries.status, [...from]),
      and(eq(formSubmissionDeliveries.status, 'sending'), lt(formSubmissionDeliveries.at, new Date(Date.now() - SENDING_GIVES_UP_MS)))
    )))
    .returning()
  return claimed ?? null
}

/**
 * The deliveries' queue (decision 0010 point 19): one job per submission and plugin, run on the worker as the system,
 * the handler as the plugin's own actor. A job whose delivery is no longer waiting (delivered, sent again by an admin,
 * or gone with a disconnected plugin or an erased submission) does nothing, so a job given twice delivers once; one
 * whose plugin is no longer connected to the form sends nothing. One that finds its delivery still being sent (an
 * earlier try of the same job, or a Send again, not yet past its time) throws, so the queue tries it later.
 */
export const formDeliveries = defineQueue<{ submissionId: string, plugin: string }>({
  name: 'forms.deliver',
  feature: 'forms',
  concurrency: 4,
  retries: FORM_DELIVERY_RETRIES,
  backoffMs: FORM_DELIVERY_BACKOFF_MS,
  timeoutMs: SUBMISSION_HANDLER_TIMEOUT_MS + 5_000,
  handle: async (ctx, { submissionId, plugin }, { last }) => {
    const [row] = await ctx.db.select().from(formSubmissions).where(eq(formSubmissions.id, submissionId))
    if (!row) return
    const [connection] = await ctx.db.select({ plugin: formPluginConnections.plugin }).from(formPluginConnections)
      .where(and(eq(formPluginConnections.formId, row.formId), eq(formPluginConnections.plugin, plugin)))
    if (!connection) return
    const claimed = await claimDelivery(ctx.db, submissionId, plugin, ['queued'])
    if (!claimed) {
      const [current] = await ctx.db.select({ status: formSubmissionDeliveries.status }).from(formSubmissionDeliveries)
        .where(and(eq(formSubmissionDeliveries.submissionId, submissionId), eq(formSubmissionDeliveries.plugin, plugin)))
      if (current?.status === 'sending') throw new Error(`Submission ${submissionId} is still being sent to the ${plugin} plugin`)
      return
    }
    const [form] = await entryBriefs(ctx.db, 'forms', [row.formId])
    if (!await deliver(ctx, plugin, toPluginSubmission(row, form?.title ?? ''), last, claimed.attempts, true) && !last) {
      throw new Error(`The ${plugin} plugin did not receive submission ${submissionId}`)
    }
  },
  // Past its tries without a last word of its own (it stopped part way): failed, so it can be sent again.
  giveUp: async (ctx, { submissionId, plugin }, error) => {
    await ctx.db.update(formSubmissionDeliveries).set({ status: 'failed', at: new Date() })
      .where(and(eq(formSubmissionDeliveries.submissionId, submissionId), eq(formSubmissionDeliveries.plugin, plugin), ne(formSubmissionDeliveries.status, 'delivered')))
    await recordError(ctx, { source: 'hook', plugin, scope: 'forms.onSubmission', error }).catch(() => null)
  }
})

/**
 * Writes a new submission's deliveries, one `queued` row and one job per plugin connected to its form, in the
 * submission's transaction (`submitForm`): they exist exactly when the submission does. The visitor's answer never
 * waits for a plugin; `submitForm` wakes the worker after the commit.
 */
export async function queueDeliveries(tx: DbOrTx, submission: { id: string, formId: string }): Promise<number> {
  const connected = await tx.select({ plugin: formPluginConnections.plugin }).from(formPluginConnections)
    .where(eq(formPluginConnections.formId, submission.formId)).orderBy(asc(formPluginConnections.plugin))
  for (const { plugin } of connected) {
    await tx.insert(formSubmissionDeliveries).values({ submissionId: submission.id, plugin, status: 'queued', attempts: 0, at: new Date() })
    await enqueue(tx, formDeliveries, { submissionId: submission.id, plugin })
  }
  return connected.length
}

/**
 * Sends a submission to a connected plugin again, now, after its tries failed (its handler failed or took too long, or
 * the plugin was off). Permission `plugins.manage`, as connecting. NOT_FOUND for an unknown submission, a plugin not
 * connected to its form, or a submission that was never sent to it (one from before it was connected: connecting is
 * no consent for those); CONFLICT when the plugin received it, while it is being sent, or while it waits for its next
 * try. The delivery is claimed before the handler runs, so two resends at once deliver it once. Audited
 * (`forms.resend`), with whether it was delivered this time.
 */
export async function resendFormSubmission(ctx: ServiceContext, formId: string, submissionId: string, input: z.input<typeof FormPluginInput>): Promise<{ delivered: boolean }> {
  assertCan(ctx.actor, 'plugins.manage')
  const { plugin } = parseInput(FormPluginInput, input)
  const form = normalizeUuid(formId)
  const key = normalizeUuid(submissionId)
  const [row] = form && key ? await ctx.db.select().from(formSubmissions).where(and(eq(formSubmissions.id, key), eq(formSubmissions.formId, form))) : []
  if (!row) throw notFound({ key: 'forms.errors.submissionNotFound' }, 'Submission not found')
  const [connection] = await ctx.db.select().from(formPluginConnections).where(and(eq(formPluginConnections.formId, row.formId), eq(formPluginConnections.plugin, plugin)))
  if (!connection) throw notFound({ key: 'forms.errors.notConnected' }, 'The plugin is not connected to this form')
  const delivery = and(eq(formSubmissionDeliveries.submissionId, row.id), eq(formSubmissionDeliveries.plugin, plugin))
  const claimed = await claimDelivery(ctx.db, row.id, plugin, ['failed'])
  if (!claimed) {
    const [earlier] = await ctx.db.select({ status: formSubmissionDeliveries.status }).from(formSubmissionDeliveries).where(delivery)
    if (!earlier) throw notFound({ key: 'forms.errors.neverSent' }, 'This submission was never sent to the plugin: there is nothing to send again')
    if (earlier.status === 'delivered') throw conflict({ key: 'forms.errors.alreadyReceived' }, 'The plugin already received this submission')
    if (earlier.status === 'queued') throw conflict({ key: 'forms.errors.waitsForRetry' }, 'The submission waits for its next try')
    throw conflict({ key: 'forms.errors.beingSent' }, 'The submission is being sent to the plugin')
  }
  const [entry] = await entryBriefs(ctx.db, 'forms', [row.formId])
  const delivered = await deliver(ctx, plugin, toPluginSubmission(row, entry?.title ?? ''), true, claimed.attempts, false)
  await recordAudit(ctx.db, ctx, {
    action: 'forms.resend',
    targetType: 'form-submission',
    targetId: row.id,
    summary: `Sent a form submission to the plugin ${plugin} again${delivered ? '' : ': it failed again'}`,
    meta: { plugin, delivered }
  })
  return { delivered }
}

/** How many form submissions a plugin was not given after all its tries, waiting to be sent again (its health). */
export async function failedDeliveriesOf(db: DbOrTx, plugin: string): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(formSubmissionDeliveries)
    .where(and(eq(formSubmissionDeliveries.plugin, plugin), eq(formSubmissionDeliveries.status, 'failed')))
  return row?.count ?? 0
}

/**
 * The deliveries of these submissions, by submission. One still `sending` long after a handler's time was up was cut
 * off. A queued try is given again by the queue, but a Send again has no job behind it, and nothing here tells the two
 * apart: it shows as `failed`, so the screen offers Send again, which claims it (`claimDelivery` takes a cut-off try).
 */
export async function deliveriesOf(ctx: ServiceContext, ids: readonly string[]): Promise<Map<string, FormSubmission['deliveries']>> {
  const out = new Map<string, FormSubmission['deliveries']>()
  if (!ids.length) return out
  const rows = await ctx.db.select().from(formSubmissionDeliveries).where(inArray(formSubmissionDeliveries.submissionId, [...ids])).orderBy(asc(formSubmissionDeliveries.plugin))
  const givenUp = Date.now() - SENDING_GIVES_UP_MS
  for (const row of rows) {
    const status = row.status === 'sending' && row.at.getTime() < givenUp ? 'failed' : row.status as FormSubmission['deliveries'][number]['status']
    out.set(row.submissionId, [...out.get(row.submissionId) ?? [], { plugin: row.plugin, status, at: toIso(row.at) }])
  }
  return out
}

// The forms connected to a plugin, forgotten when it is uninstalled (review foundation 1): installed again, it receives
// no submissions until an admin connects it again, and nothing that failed before is sent to it.
registerPluginOwnedData({
  key: 'forms',
  forget: async (tx, plugin) => forgetFormPlugin(tx, plugin)
})
