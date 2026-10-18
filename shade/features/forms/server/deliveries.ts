import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { asPluginItself, type ServiceContext } from '../../../platform/context'
import { notFound, parseInput, validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { isPluginOn } from '../../../platform/plugins/switch'
import { normalizeUuid, toIso } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server'
import { forms as formsTable } from '../../entries/server'
import { recordError } from '../../errors/server'
import { FormPluginInput, type FormPlugins, type FormSubmission, type PluginFormSubmission } from '../shared/forms'
import { formPluginConnections, formSubmissionDeliveries, formSubmissions } from './forms.sql'

/*
 * Form submissions for plugins (decision 0055). Forms are made by admins at runtime, so a plugin cannot ask for one
 * in its manifest: a plugin that can receive submissions (`forms.onSubmission`, the `formSubmissions` ability on its
 * install consent) gets the submissions of the forms an admin connects to it on the Form submissions screen, which is
 * the consent per form. The handler runs after the submission is stored and committed, as the plugin's own actor; a
 * handler that fails never loses the submission: the error goes to the error log, and the screen offers to send it
 * again. Plugins never get `collections.forms.*`.
 */

/** What a plugin's `forms.onSubmission` is. */
export type FormSubmissionHandler = (ctx: ServiceContext, submission: PluginFormSubmission) => Promise<void>

const handlers = new Map<string, FormSubmissionHandler>()

/** Registers a plugin's submission handler (the forms slot does this from `forms.onSubmission`). */
export function registerSubmissionHandler(plugin: string, handler: FormSubmissionHandler): void {
  if (handlers.has(plugin)) throw new Error(`Form submissions of "${plugin}" already have a handler`)
  handlers.set(plugin, handler)
}

/** Forgets a plugin's handler (the slot's reset before the catalog loads again). */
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

/** The plugins connected to a form and those that could be. Permission `collections.forms.read`. */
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
 * Connects a plugin to a form: from now on it receives the form's submissions. Permission `collections.forms.update`,
 * which also decides where a form's submissions are emailed. VALIDATION for a plugin that cannot receive submissions
 * (no `forms.onSubmission`, or not loaded); NOT_FOUND for an unknown form. Connecting again changes nothing. Audited
 * (`forms.connect`).
 */
export async function connectFormPlugin(ctx: ServiceContext, formId: string, input: z.input<typeof FormPluginInput>): Promise<FormPlugins> {
  assertCan(ctx.actor, 'collections.forms.update')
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
 * Disconnects a plugin from a form: it receives none of its submissions any more. Permission
 * `collections.forms.update`. NOT_FOUND when it is not connected. Audited (`forms.disconnect`).
 */
export async function disconnectFormPlugin(ctx: ServiceContext, formId: string, plugin: string): Promise<FormPlugins> {
  assertCan(ctx.actor, 'collections.forms.update')
  const key = await formKey(ctx, formId)
  await ctx.db.transaction(async (tx) => {
    const [removed] = await tx.delete(formPluginConnections).where(and(eq(formPluginConnections.formId, key), eq(formPluginConnections.plugin, plugin))).returning()
    if (!removed) throw notFound('The plugin is not connected to this form')
    await recordAudit(tx, ctx, { action: 'forms.disconnect', targetType: 'form', targetId: key, summary: `Disconnected the plugin ${plugin} from a form`, meta: { plugin } })
  })
  return listFormPlugins(ctx, key)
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

/**
 * Sends one submission to one plugin, as the plugin itself, and records how it went. A plugin that is off or not
 * loaded receives nothing (failed, without an error: nothing ran). A handler that throws is recorded as failed and its
 * error goes to the error log (`hook`, scope `forms.onSubmission`). Never throws. True when delivered.
 */
async function deliver(ctx: ServiceContext, plugin: string, submission: PluginFormSubmission): Promise<boolean> {
  const handler = handlers.get(plugin)
  let delivered = false
  if (handler && isPluginOn(plugin)) {
    try {
      await handler(asPluginItself(ctx, plugin), submission)
      delivered = true
    } catch (error) {
      console.error(`[forms] the ${plugin} plugin could not receive submission ${submission.id}`, error)
      await recordError(ctx, { source: 'hook', plugin, scope: 'forms.onSubmission', error })
    }
  }
  const status = delivered ? 'delivered' : 'failed'
  try {
    await ctx.db.insert(formSubmissionDeliveries).values({ submissionId: submission.id, plugin, status, at: new Date() })
      .onConflictDoUpdate({
        target: [formSubmissionDeliveries.submissionId, formSubmissionDeliveries.plugin],
        set: { status, attempts: sql`${formSubmissionDeliveries.attempts} + 1`, at: new Date() }
      })
  } catch (error) {
    console.error(`[forms] could not record the delivery of submission ${submission.id} to ${plugin}`, error)
  }
  return delivered
}

/**
 * Sends a new submission to every plugin connected to its form, one after another (`submitForm`, after the
 * submission is stored and committed). Never throws: the visitor's submission is kept whatever a plugin does.
 */
export async function deliverSubmission(ctx: ServiceContext, row: typeof formSubmissions.$inferSelect, formTitle: string): Promise<void> {
  try {
    const connected = await ctx.db.select({ plugin: formPluginConnections.plugin }).from(formPluginConnections)
      .where(eq(formPluginConnections.formId, row.formId)).orderBy(asc(formPluginConnections.plugin))
    for (const { plugin } of connected) await deliver(ctx, plugin, toPluginSubmission(row, formTitle))
  } catch (error) {
    console.error(`[forms] submission ${row.id} could not be sent to its plugins`, error)
  }
}

/**
 * Sends a submission to a connected plugin again (after its handler failed, or the plugin was off). Permission
 * `collections.forms.update`. NOT_FOUND for an unknown submission or a plugin not connected to its form. Audited
 * (`forms.resend`), with whether it was delivered this time.
 */
export async function resendFormSubmission(ctx: ServiceContext, formId: string, submissionId: string, input: z.input<typeof FormPluginInput>): Promise<{ delivered: boolean }> {
  assertCan(ctx.actor, 'collections.forms.update')
  const { plugin } = parseInput(FormPluginInput, input)
  const form = normalizeUuid(formId)
  const key = normalizeUuid(submissionId)
  const [row] = form && key ? await ctx.db.select().from(formSubmissions).where(and(eq(formSubmissions.id, key), eq(formSubmissions.formId, form))) : []
  if (!row) throw notFound('Submission not found')
  const [connection] = await ctx.db.select().from(formPluginConnections).where(and(eq(formPluginConnections.formId, row.formId), eq(formPluginConnections.plugin, plugin)))
  if (!connection) throw notFound('The plugin is not connected to this form')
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

/** The deliveries of these submissions, by submission. */
export async function deliveriesOf(ctx: ServiceContext, ids: readonly string[]): Promise<Map<string, FormSubmission['deliveries']>> {
  const out = new Map<string, FormSubmission['deliveries']>()
  if (!ids.length) return out
  const rows = await ctx.db.select().from(formSubmissionDeliveries).where(inArray(formSubmissionDeliveries.submissionId, [...ids])).orderBy(asc(formSubmissionDeliveries.plugin))
  for (const row of rows) out.set(row.submissionId, [...out.get(row.submissionId) ?? [], { plugin: row.plugin, status: row.status as 'delivered' | 'failed', at: toIso(row.at) }])
  return out
}
