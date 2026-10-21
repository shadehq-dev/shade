import { and, asc, eq, inArray, lt, ne, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { asPluginItself, type ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { conflict, notFound, parseInput, validation } from '../../../kernel/errors'
import { assertCan } from '../../../kernel/permissions'
import { isPluginOn } from '../../../kernel/plugins/switch'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers'
import { recordAudit } from '../../audit/server'
import { forms as formsTable } from '../../entries/server'
import { recordError } from '../../errors/server'
import { FormPluginInput, type FormPlugins, type FormSubmission, type PluginFormSubmission } from '../shared/forms'
import { formPluginConnections, formSubmissionDeliveries, formSubmissions } from './forms.sql'

/*
 * Form submissions for plugins (decision 0010). Forms are made by admins at runtime, so a plugin cannot ask for one
 * in its manifest: a plugin that can receive submissions (`forms.onSubmission`, the `formSubmissions` ability on its
 * install consent) gets the submissions of the forms an admin connects to it on the Form submissions screen, which is
 * the consent per form. Connecting, disconnecting and sending again are for admins (`plugins.manage`): where visitors'
 * personal data goes is decided by whoever decides which plugins run. The handler runs after the submission is stored
 * and committed and the visitor has their answer, as the plugin's own actor, for at most
 * `SUBMISSION_HANDLER_TIMEOUT_MS`; a handler that fails or does not answer never loses the submission: the error goes
 * to the error log, and the screen offers to send it again. Plugins never get `collections.forms.*`.
 */

/** What a plugin's `forms.onSubmission` is. */
export type FormSubmissionHandler = (ctx: ServiceContext, submission: PluginFormSubmission) => Promise<void>

/** How long a plugin's handler may take for one submission before its delivery is recorded as failed. */
export const SUBMISSION_HANDLER_TIMEOUT_MS = 10_000
/**
 * A delivery still `sending` after this long was cut off (the process stopped while the handler ran): it counts as
 * failed, so it can be sent again. Well beyond the handler's timeout, so a delivery under way is never sent twice.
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
  const [form] = key ? await ctx.db.select({ id: formsTable.id }).from(formsTable).where(eq(formsTable.id, key)) : []
  if (!form) throw notFound('Form not found')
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
  if (!handlers.has(plugin)) throw validation(`The plugin "${plugin}" cannot receive form submissions`, [{ path: 'plugin', message: 'Cannot receive form submissions' }])
  await ctx.db.transaction(async (tx) => {
    const [added] = await tx.insert(formPluginConnections).values({ formId: key, plugin }).onConflictDoNothing().returning()
    if (added) await recordAudit(tx, ctx, { action: 'forms.connect', targetType: 'form', targetId: key, summary: `Connected the plugin ${plugin} to a form: it receives its submissions`, meta: { plugin } })
  })
  return listFormPlugins(ctx, key)
}

/**
 * Disconnects a plugin from a form: it receives none of its submissions any more. Permission `plugins.manage`, as
 * connecting. NOT_FOUND when it is not connected. Audited (`forms.disconnect`).
 */
export async function disconnectFormPlugin(ctx: ServiceContext, formId: string, plugin: string): Promise<FormPlugins> {
  assertCan(ctx.actor, 'plugins.manage')
  const key = await formKey(ctx, formId)
  await ctx.db.transaction(async (tx) => {
    const [removed] = await tx.delete(formPluginConnections).where(and(eq(formPluginConnections.formId, key), eq(formPluginConnections.plugin, plugin))).returning()
    if (!removed) throw notFound('The plugin is not connected to this form')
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
 * Sends one submission to one plugin whose delivery is claimed (`sending`), as the plugin itself, and records how it
 * went. A plugin that is off or not loaded receives nothing (failed, without an error: nothing ran). A handler that
 * throws or does not answer in time is recorded as failed and its error goes to the error log (`hook`, scope
 * `forms.onSubmission`). Never throws. True when delivered.
 */
async function deliver(ctx: ServiceContext, plugin: string, submission: PluginFormSubmission): Promise<boolean> {
  const handler = handlers.get(plugin)
  let delivered = false
  if (handler && isPluginOn(plugin)) {
    try {
      await runHandler(handler, asPluginItself(ctx, plugin), submission)
      delivered = true
    } catch (error) {
      console.error(`[forms] the ${plugin} plugin could not receive submission ${submission.id}`, error)
      await recordError(ctx, { source: 'hook', plugin, scope: 'forms.onSubmission', error }).catch(() => null)
    }
  }
  try {
    await ctx.db.update(formSubmissionDeliveries).set({ status: delivered ? 'delivered' : 'failed', at: new Date() })
      .where(and(eq(formSubmissionDeliveries.submissionId, submission.id), eq(formSubmissionDeliveries.plugin, plugin)))
  } catch (error) {
    console.error(`[forms] could not record the delivery of submission ${submission.id} to ${plugin}`, error)
  }
  return delivered
}

/** Sends a new submission to every plugin connected to its form, side by side. Never throws. */
async function deliverSubmission(ctx: ServiceContext, row: typeof formSubmissions.$inferSelect, formTitle: string): Promise<void> {
  try {
    const connected = await ctx.db.select({ plugin: formPluginConnections.plugin }).from(formPluginConnections)
      .where(eq(formPluginConnections.formId, row.formId)).orderBy(asc(formPluginConnections.plugin))
    const submission = toPluginSubmission(row, formTitle)
    // Settled one by one: one plugin's failure never cuts the others short, and every delivery is recorded before
    // settleFormDeliveries returns.
    await Promise.allSettled(connected.map(async ({ plugin }) => {
      try {
        // Claimed first: the submission's row shows it under way, and nothing sends it again meanwhile.
        const [claimed] = await ctx.db.insert(formSubmissionDeliveries).values({ submissionId: row.id, plugin, status: 'sending', at: new Date() })
          .onConflictDoNothing().returning()
        if (claimed) await deliver(ctx, plugin, submission)
      } catch (error) {
        console.error(`[forms] submission ${row.id} could not be sent to ${plugin}`, error)
        await recordError(ctx, { source: `plugin:${plugin}`, plugin, scope: 'forms.onSubmission', error }).catch(() => null)
      }
    }))
  } catch (error) {
    console.error(`[forms] submission ${row.id} could not be sent to its plugins`, error)
    await recordError(ctx, { source: 'hook', scope: 'forms.onSubmission', error }).catch(() => null)
  }
}

/** Deliveries under way in this process (`sendSubmissionToPlugins`), until they are recorded. */
const pending = new Set<Promise<void>>()

/**
 * Sends a new submission to the plugins connected to its form, in the background (`submitForm`, after the
 * submission is stored and committed): the visitor's answer never waits for a plugin. Each handler has
 * `SUBMISSION_HANDLER_TIMEOUT_MS`; whatever fails is recorded as a failed delivery and in the error log.
 */
export function sendSubmissionToPlugins(ctx: ServiceContext, row: typeof formSubmissions.$inferSelect, formTitle: string): void {
  const running: Promise<void> = deliverSubmission(ctx, row, formTitle).finally(() => pending.delete(running))
  pending.add(running)
}

/**
 * Waits until the deliveries under way in this process are recorded, those started meanwhile too: before the API
 * closes its database connections, and in tests. Each takes at most the handler's timeout.
 */
export async function settleFormDeliveries(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending])
}

/**
 * Sends a submission to a connected plugin again, after it was not delivered (its handler failed or took too long, or
 * the plugin was off). Permission `plugins.manage`, as connecting. NOT_FOUND for an unknown submission, a plugin not
 * connected to its form, or a submission that was never sent to it (one from before it was connected: connecting is
 * no consent for those); CONFLICT when the plugin received it, or while it is being sent. The delivery is claimed
 * before the handler runs, so two resends at once deliver it once. Audited (`forms.resend`), with whether it was
 * delivered this time.
 */
export async function resendFormSubmission(ctx: ServiceContext, formId: string, submissionId: string, input: z.input<typeof FormPluginInput>): Promise<{ delivered: boolean }> {
  assertCan(ctx.actor, 'plugins.manage')
  const { plugin } = parseInput(FormPluginInput, input)
  const form = normalizeUuid(formId)
  const key = normalizeUuid(submissionId)
  const [row] = form && key ? await ctx.db.select().from(formSubmissions).where(and(eq(formSubmissions.id, key), eq(formSubmissions.formId, form))) : []
  if (!row) throw notFound('Submission not found')
  const [connection] = await ctx.db.select().from(formPluginConnections).where(and(eq(formPluginConnections.formId, row.formId), eq(formPluginConnections.plugin, plugin)))
  if (!connection) throw notFound('The plugin is not connected to this form')
  const delivery = and(eq(formSubmissionDeliveries.submissionId, row.id), eq(formSubmissionDeliveries.plugin, plugin))
  const [claimed] = await ctx.db.update(formSubmissionDeliveries)
    .set({ status: 'sending', attempts: sql`${formSubmissionDeliveries.attempts} + 1`, at: new Date() })
    .where(and(delivery, or(
      eq(formSubmissionDeliveries.status, 'failed'),
      and(eq(formSubmissionDeliveries.status, 'sending'), lt(formSubmissionDeliveries.at, new Date(Date.now() - SENDING_GIVES_UP_MS)))
    )))
    .returning()
  if (!claimed) {
    const [earlier] = await ctx.db.select({ status: formSubmissionDeliveries.status }).from(formSubmissionDeliveries).where(delivery)
    if (!earlier) throw notFound('This submission was never sent to the plugin: there is nothing to send again')
    if (earlier.status === 'delivered') throw conflict('The plugin already received this submission')
    throw conflict('The submission is being sent to the plugin')
  }
  const [title] = await ctx.db.select({ title: formsTable.title }).from(formsTable).where(eq(formsTable.id, row.formId))
  const delivered = await deliver(ctx, plugin, toPluginSubmission(row, title?.title ?? ''))
  await recordAudit(ctx.db, ctx, {
    action: 'forms.resend',
    targetType: 'form-submission',
    targetId: row.id,
    summary: `Sent a form submission to the plugin ${plugin} again${delivered ? '' : ': it failed again'}`,
    meta: { plugin, delivered }
  })
  return { delivered }
}

/**
 * The deliveries of these submissions, by submission. One still `sending` long after a handler's time was up was cut
 * off, and shows as failed.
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
