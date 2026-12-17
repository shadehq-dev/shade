import { registerModuleOwnedData } from '../../../../kernel/modules/owned-data.ts'
import { and, eq, getTableName, inArray, like, lt, lte, or } from 'drizzle-orm'
import * as z from 'zod'
import { asModule, type ServiceContext } from '../../../../kernel/context.ts'
import { conflict, forbidden, parseInput, refusedAction, ShadeError, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { requireCapability, requireModuleCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { EmailMessage, EmailSubject } from '../../../email/email/server/index.ts'
import { accountIdsOf } from '../../../../features/privacy/server/index.ts'
import { cancelJob, defineQueue, enqueue } from '../../../../kernel/queue/queue.ts'
import { isMethodReady, notificationMethod, type MethodDelivery, type MethodOutcome, type NotificationMethod, type NotifyPerson } from './methods.ts'
import { notifications } from './notify.sql.ts'
import { chosenMethodsOf, declaredMethods } from './preferences.ts'
import './email-method.ts'
import './kept-data.ts'
import { db, own } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Notify (decision 0013 point 20; decision 0002 point 9.6): one way for a module to tell a person something, through
 * notification methods (`methods.ts`); email is the first (SMTP or Brevo, the email service's). Which notification methods a message takes is
 * decided when it goes (`routeFor`): the ones the person chose (their opt-in, kept with their account,
 * `preferences.ts`; email when they chose nothing) that the module declares and whose provider is ready. When none of
 * their chosen notification methods can take it, it falls back to email; when email can't either, it fails visibly (a CONFLICT at
 * once, `failed` with the reason when planned), never quietly. A message goes at once, or at a set time (`at`): then it is
 * kept in Postgres under the module's own key, can be moved (the same key again) or called off (`cancelNotification`),
 * and a job on the queue sends it when it is due (`notifyQueue`, decision 0007 point 8: the job waits in Postgres with the
 * notification's time and key, no poller). The appointments module's booking reminders are the first.
 *
 * - Only from the module's own context, with the `notify` capability (`requireCapability`), as kv and files.
 * - Plan a message in the transaction of the change it is about (`withDb(ctx, tx)`): a
 *   booking that rolls back plans nothing, and calling it off with the cancellation is kept exactly when that is.
 * - When it is due, it goes only while the module is on and still has the capability; otherwise it is `skipped`.
 */

/** What a notification says, and to whom. */
export const NotificationMessage = z.object({
  to: z.object({ email: z.email().max(254) }),
  subject: EmailSubject,
  text: z.string().min(1).max(100_000),
  replyTo: z.string().trim().pipe(z.email().max(254)).optional(),
  /** Files sent with it (an invoice), as email's; only with a message sent at once, never kept for later. */
  attachments: EmailMessage.shape.attachments
})
export type NotificationMessage = z.input<typeof NotificationMessage>

/** A planned notification's key: 1 to 200 letters, digits and `:._-` (`reminder:<appointment id>`). */
const NotificationKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/, 'A key is 1 to 200 letters, digits and :._-')

/** How many due notifications one run of the worker sends. */
const BATCH = 50

/** The module whose context this is, with the `notify` capability, and the notification methods it declares. */
async function checkedWith(ctx: ServiceContext): Promise<{ plugin: string, declared: string[] }> {
  const { plugin, params } = await requireModuleCapability(ctx, 'notify', () => forbidden({ key: 'notify.errors.modulesOwn' }, 'Notifications are a module\'s own: use the context SHADE gave the module\'s code'))
  return { plugin, declared: declaredMethods(params) }
}

/** The module whose context this is, with the `notify` capability. */
async function checked(ctx: ServiceContext): Promise<string> {
  return (await checkedWith(ctx)).plugin
}

/** One notification method a message takes, with the person's address on it. */
interface Leg { method: NotificationMethod, address: string }

/**
 * The notification methods a message to `person` takes now (decision 0002 point 9.6): those the person chose, in their order (email
 * when they chose nothing), each only when the module declares it, a provider gives it and is ready, it has the
 * person's address, and the person opted into it (every notification method but email). None of them: email, as the fallback
 * (`fellBack`). Empty when email can't take it either: the caller fails visibly.
 */
export async function routeFor(ctx: DataContext, person: NotifyPerson, declared: readonly string[]): Promise<{ legs: Leg[], fellBack: boolean }> {
  const chosen = await chosenMethodsOf(db(ctx), await accountIdsOf(ctx, person.email.toLowerCase()))
  const usable = async (name: string): Promise<Leg | null> => {
    const method = notificationMethod(name)
    if (!method || !declared.includes(name)) return null
    // Never a notification method the person did not opt into, whatever asked for it.
    if (method.needsOptIn && !chosen.includes(name)) return null
    const address = method.addressOf(person)
    if (!address || !(await isMethodReady(db(ctx), name))) return null
    return { method, address }
  }
  const wanted = chosen.length ? chosen : ['email']
  const legs = (await Promise.all(wanted.map(usable))).filter((leg): leg is Leg => leg !== null)
  if (legs.length || wanted.includes('email')) return { legs, fellBack: false }
  const email = await usable('email')
  return { legs: email ? [email] : [], fellBack: true }
}

/** No notification method can take the message: said so, never skipped quietly. */
const noMethod = () => conflict({ key: 'notify.errors.noMethod' }, 'No notification method can reach this person now: set up email, or the method they chose')

/**
 * Sends one message through its route, every leg one after another: the notification methods it went through (`methods`), and why
 * none did when none did (a blocked address, the day's limit). A leg's refusal (a ShadeError) is kept while another leg
 * may still send; when none sent it is thrown, so the caller fails visibly.
 */
async function sendThrough(ctx: ServiceContext, legs: readonly Leg[], message: Omit<MethodDelivery, 'to'>): Promise<{ methods: string[], notSent: Exclude<MethodOutcome, 'sent'> | null, refused: string | null }> {
  if (!legs.length) throw noMethod()
  const methods: string[] = []
  let notSent: Exclude<MethodOutcome, 'sent'> | null = null
  let refusal: ShadeError | null = null
  for (const leg of legs) {
    try {
      const outcome = await leg.method.send(ctx, { ...message, to: leg.address })
      if (outcome === 'sent') methods.push(leg.method.name)
      else notSent ??= outcome
    } catch (error) {
      if (!(error instanceof ShadeError)) throw error
      refusal ??= error
    }
  }
  if (!methods.length && refusal) throw refusal
  return { methods, notSent: methods.length ? null : notSent, refused: refusal ? refusal.message.slice(0, 500) : null }
}

/**
 * Tells a person something (decision 0013 point 20). Without `at`, or with an `at` that has passed, it goes now. With
 * a later `at` it is kept under `key` (required then) and sent when due; the same key again replaces it (a moved
 * appointment).
 */
export async function notify(ctx: ServiceContext, input: NotificationMessage, options: { key?: string, at?: Date } = {}): Promise<void> {
  const { plugin, declared } = await checkedWith(ctx)
  const message = parseInput(NotificationMessage, input)
  if (!options.at || options.at.getTime() <= Date.now()) {
    // A time that has passed under a key still replaces the one planned under it: the old time must not send it again.
    if (options.at && options.key !== undefined) await cancelNotification(ctx, options.key)
    // Files go by email only, never through a notification method that would drop them.
    const route = await routeFor(ctx, message.to, message.attachments?.length ? declared.filter(name => name === 'email') : declared)
    await sendThrough(ctx, route.legs, { plugin, subject: message.subject, text: message.text, ...(message.replyTo ? { replyTo: message.replyTo } : {}), ...(message.attachments ? { attachments: message.attachments } : {}) })
    return
  }
  // A file is never kept for later: a planned message is text only.
  if (message.attachments?.length) throw validation({ key: 'notify.errors.attachmentsAtOnce' }, 'Attachments go only with a notification sent at once', [{ path: 'attachments', message: 'Not with a later time', key: 'notify.errors.notLater' }])
  const key = parseInput(NotificationKey, options.key)
  const values = { recipient: message.to.email, subject: message.subject, body: message.text, replyTo: message.replyTo ?? null, sendAt: options.at, status: 'scheduled' as const, sentAt: null, methods: [], error: null }
  const [row] = await db(ctx).insert(notifications).values({ module: plugin, key, ...values })
    .onConflictDoUpdate({ target: [notifications.module, notifications.key], set: values })
    .returning({ id: notifications.id })
  // Its job waits for the time, under the same key: moving the notification moves the job (decision 0007 point 8).
  await enqueue(db(ctx), notifyQueue, { id: row!.id }, { runAt: options.at, key: jobKey(plugin, key) })
}

/** A notification's job key: the module's own key, under the module. */
const jobKey = (plugin: string, key: string) => `${plugin}:${key}`

/** Calls off a planned notification by its key; whether one was waiting. One already sent stays sent. */
export async function cancelNotification(ctx: ServiceContext, key: string): Promise<boolean> {
  const plugin = await checked(ctx)
  const name = parseInput(NotificationKey, key)
  const cancelled = await db(ctx).update(notifications).set({ status: 'cancelled' })
    .where(and(eq(notifications.module, plugin), eq(notifications.key, name), eq(notifications.status, 'scheduled'))).returning({ id: notifications.id })
  await cancelJob(db(ctx), notifyQueue, jobKey(plugin, name))
  return cancelled.length > 0
}

/**
 * Calls off the module's planned notifications under `key`: the one with that key and those under `<key>:` (the
 * admins' copies an untrusted module plans, decision 0011 point 21). How many were waiting.
 */
export async function cancelNotificationsUnder(ctx: ServiceContext, key: string): Promise<number> {
  const plugin = await checked(ctx)
  const name = parseInput(NotificationKey, key)
  const cancelled = await db(ctx).update(notifications).set({ status: 'cancelled' })
    .where(and(eq(notifications.module, plugin), eq(notifications.status, 'scheduled'), or(eq(notifications.key, name), like(notifications.key, `${name.replace(/[\\%_]/g, '\\$&')}:%`))))
    .returning({ key: notifications.key })
  for (const row of cancelled) await cancelJob(db(ctx), notifyQueue, jobKey(plugin, row.key))
  return cancelled.length
}

/**
 * How long a claimed notification may stay `sending` before a later try takes it over: well past the job's 30-second
 * time, so only a try that was cut off (the worker stopped) is overtaken.
 */
const SENDING_GIVES_UP_MS = 5 * 60_000

/**
 * Sends one planned notification, by id, if it still waits: it is claimed first (`scheduled` → `sending`, `sent_at`
 * the claim time), so it goes once whoever runs it; then sent through its notification method, and only then `sent`. One whose
 * module is off or lost the capability is `skipped`; one the notification method refuses (a ShadeError: not set up, an odd message)
 * is `failed` with the reason (email that fails to arrive is the email service's to try again). Any other failure (the
 * database) puts it back to `scheduled` and throws, so its job tries again; a claim left `sending` by a try that was
 * cut off is taken over after `SENDING_GIVES_UP_MS`. How it went, or null when it no longer waited (sent, called off,
 * deleted with its module). Throws when another try is still sending it, so the job tries later.
 */
async function deliver(ctx: ServiceContext, id: string, now: Date): Promise<'sent' | 'skipped' | 'failed' | null> {
  const [row] = await db(ctx).update(notifications).set({ status: 'sending', sentAt: new Date() })
    .where(and(eq(notifications.id, id), or(
      eq(notifications.status, 'scheduled'),
      and(eq(notifications.status, 'sending'), lt(notifications.sentAt, new Date(Date.now() - SENDING_GIVES_UP_MS)))
    ))).returning()
  if (!row) {
    const [current] = await db(ctx).select({ status: notifications.status }).from(notifications).where(eq(notifications.id, id))
    if (current?.status === 'sending') throw new StillSending(`Notification ${id} is still being sent`)
    return null
  }
  const claimed = and(eq(notifications.id, id), eq(notifications.status, 'sending'), eq(notifications.sentAt, row.sentAt!))
  let went: { methods: string[], note: string | null }
  try {
    if (!isInstalledModuleOn(row.module)) throw new Skipped('The module is off')
    // Only the capability's own refusal skips it; a check that fails otherwise (the database) is tried again.
    const params = await requireCapability(asModule(ctx, row.module), 'notify').catch((error: unknown) => {
      throw refusedAction(error) === 'capability.notify' ? new Skipped('The module no longer has the notify capability') : error
    })
    // Routed when it goes, not when it was planned: the person's choice and the providers as they are now.
    const { legs, fellBack } = await routeFor(ctx, { email: row.recipient }, declaredMethods(params))
    const result = await sendThrough(ctx, legs, { plugin: row.module, subject: row.subject, text: row.body, ...(row.replyTo ? { replyTo: row.replyTo } : {}) })
    // A blocked address (decision 0013 point 22), or over the emails-per-day limit (decision 0004 point 15): not sent, and said so.
    if (!result.methods.length) throw new Skipped(result.notSent ?? 'Not sent')
    went = { methods: result.methods, note: [fellBack ? 'Fell back to email: none of the person\'s chosen notification methods could take it' : null, result.refused].filter(Boolean).join('; ') || null }
  } catch (error) {
    const skipped = error instanceof Skipped
    if (!skipped && !(error instanceof ShadeError)) {
      await db(ctx).update(notifications).set({ status: 'scheduled', sentAt: null }).where(claimed)
      throw error
    }
    await db(ctx).update(notifications).set({ status: skipped ? 'skipped' : 'failed', sentAt: null, error: error instanceof Error ? error.message.slice(0, 500) : 'Failed' }).where(claimed)
    return skipped ? 'skipped' : 'failed'
  }
  // A fallback, or a chosen notification method that refused while another sent, stays written on it.
  await db(ctx).update(notifications).set({ status: 'sent', sentAt: now, methods: went.methods, error: went.note }).where(claimed)
  return 'sent'
}

/**
 * The planned notifications' jobs (decision 0007 point 8): each waits on the queue until its time, then sends its notification
 * (`deliver`), as the system on the worker. A refusal is recorded on the notification, not tried again; a try that
 * fails otherwise (the database), or meets the notification still being sent, is tried again, three times; past them
 * the notification is `failed`.
 */
export const notifyQueue = defineQueue<{ id: string }>({
  name: 'notify.send',
  feature: 'notify',
  concurrency: 2,
  retries: 3,
  backoffMs: 60_000,
  timeoutMs: 30_000,
  handle: async (ctx, { id }) => {
    await deliver(ctx, id, new Date())
  },
  giveUp: async (ctx, { id }, error) => {
    await db(ctx).update(notifications).set({ status: 'failed', sentAt: null, error: error instanceof Error ? error.message.slice(0, 500) : 'Failed' })
      .where(and(eq(notifications.id, id), inArray(notifications.status, ['scheduled', 'sending'])))
  }
})

class Skipped extends Error {}

/** Another try is sending the notification now: a job tries again later, a run of the due ones leaves it to that try. */
class StillSending extends Error {}

/**
 * Sends the notifications that are due by `now`, at most `BATCH`, at once (tests, and modules' tests through the SDK's
 * testing entry; the worker sends them through their jobs): each goes once (`deliver`), and its job is taken back. One
 * that another run is sending at the same moment is left to it.
 * Needs `settings.update` (the system). Returns the counts.
 */
export async function sendDueNotifications(ctx: ServiceContext, now = new Date()): Promise<{ sent: number, skipped: number, failed: number }> {
  assertCan(ctx.actor, 'settings.update')
  const due = await db(ctx).select({ id: notifications.id, plugin: notifications.module, key: notifications.key }).from(notifications)
    .where(and(eq(notifications.status, 'scheduled'), lte(notifications.sendAt, now))).orderBy(notifications.sendAt).limit(BATCH)
  const result = { sent: 0, skipped: 0, failed: 0 }
  for (const row of due) {
    const outcome = await deliver(ctx, row.id, now).catch((error: unknown) => {
      if (error instanceof StillSending) return null
      throw error
    })
    if (!outcome) continue
    result[outcome]++
    await cancelJob(db(ctx), notifyQueue, jobKey(row.plugin, row.key))
  }
  return result
}

/** Deletes every notification of a module (uninstalling it); returns how many. */
export async function forgetNotifications(ctx: DataContext, plugin: string): Promise<number> {
  return (await db(ctx).delete(notifications).where(eq(notifications.module, plugin)).returning({ id: notifications.id })).length
}

/** A module's planned notifications not sent yet, by send time (tests, and the module's own screens). */
export async function scheduledNotifications(ctx: DataContext, plugin: string, before?: Date): Promise<(typeof notifications.$inferSelect)[]> {
  return db(ctx).select().from(notifications)
    .where(and(eq(notifications.module, plugin), eq(notifications.status, 'scheduled'), before ? lte(notifications.sendAt, before) : undefined))
    .orderBy(notifications.sendAt)
}

// A module's notifications, planned ones too, backed up and forgotten when it is uninstalled, so nothing more is sent
// for it (review foundation 1).
registerModuleOwnedData({
  key: 'notifications',
  backup: own(async (db, plugin) => ({ [getTableName(notifications)]: await db.select().from(notifications).where(eq(notifications.module, plugin)) })),
  forget: own(async (tx, plugin) => ({ notifications: await forgetNotifications({ db: tx }, plugin) }))
})
