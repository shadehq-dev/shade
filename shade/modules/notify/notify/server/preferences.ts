import { and, asc, eq, inArray } from 'drizzle-orm'
import * as z from 'zod'
import { requestAccountOf, type ServiceContext, inTransaction } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { forbidden, parseInput } from '../../../../kernel/errors.ts'
import { requireModuleCapability } from '../../../../kernel/modules/capabilities/index.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { registerAccountData } from '../../../../features/privacy/server/index.ts'
import { METHOD_NAME, isMethodReady, notificationMethod } from './methods.ts'
import { notificationMethodChoices } from './preferences.sql.ts'
import { db, own } from './data.ts'

/*
 * A person's own choice of notification methods (decision 0002 point 9.6), kept with their account account. Choosing a notification method
 * is their opt-in to it; a person who chose nothing gets email. Only the signed-in account of the request a module's account
 * route serves reads or changes their own choice (as `assignAccountRole`, decision 0009): never an id a module took from a
 * body, a schedule or a public route, so a module cannot opt someone into a notification method, nor spoof their choice.
 */

/** A notification method a module offers a person, and whether they chose it. */
export interface NotificationMethodChoice {
  /** `email`. */
  name: string
  /** The person chose it (email also when they chose nothing). */
  chosen: boolean
  /** Its provider is set up and on now; one that isn't falls back to email. */
  ready: boolean
}

const ChosenMethods = z.array(z.string().regex(METHOD_NAME)).max(5)

/** The module, its declared notification methods, and the request's signed-in account (`by`, its `request.account`). */
async function ownChoice(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<{ declared: string[], account: string }> {
  const { params } = await requireModuleCapability(ctx, 'notify', () => forbidden({ key: 'notify.errors.modulesOwn' }, 'Notifications are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const account = normalizeUuid(by?.id ?? '')
  if (!account) throw forbidden({ key: 'notify.errors.signedInOnly' }, 'Only a signed-in account chooses their notification methods')
  if (normalizeUuid(requestAccountOf(ctx) ?? '') !== account) throw forbidden({ key: 'notify.errors.requestAccountOnly' }, 'Only the signed-in account of this request chooses their notification methods')
  return { declared: declaredMethods(params), account }
}

/** The notification methods a module's `notify` capability declares (none for core's own contexts). */
export function declaredMethods(params: Record<string, unknown> | null): string[] {
  const methods = params?.['methods']
  return Array.isArray(methods) ? methods.filter((name): name is string => typeof name === 'string') : []
}

/** The notification methods the accounts of this address chose, in the order chosen; none means email. */
export async function chosenMethodsOf(db: DbOrTx, accountIds: readonly string[]): Promise<string[]> {
  if (!accountIds.length) return []
  const rows = await db.select({ method: notificationMethodChoices.method }).from(notificationMethodChoices)
    .where(inArray(notificationMethodChoices.accountId, [...accountIds])).orderBy(asc(notificationMethodChoices.chosenAt), asc(notificationMethodChoices.method))
  return [...new Set(rows.map(row => row.method))]
}

/**
 * The notification methods this module offers the signed-in account of the request, each with whether they chose it and whether it
 * works now. Only in the module's account route, for `request.account`.
 */
export async function notifyChoices(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<NotificationMethodChoice[]> {
  const { declared, account } = await ownChoice(ctx, by)
  const chosen = await chosenMethodsOf(db(ctx), [account])
  const offered = declared.filter(name => notificationMethod(name))
  return Promise.all(offered.map(async name => ({
    name,
    chosen: chosen.length ? chosen.includes(name) : name === 'email',
    ready: await isMethodReady(db(ctx), name)
  })))
}

/**
 * Saves the signed-in account's choice among the notification methods this module offers: those in `methods` are chosen (their opt-in,
 * with its time; one chosen before keeps its time), the module's other notification methods are not. Notification methods other modules offer
 * stay as the person chose them. A notification method the module does not declare, or that no provider gives, is refused.
 */
export async function chooseNotificationMethods(ctx: ServiceContext, by: { id: string } | null | undefined, methods: readonly string[]): Promise<NotificationMethodChoice[]> {
  const { declared, account } = await ownChoice(ctx, by)
  const wanted = [...new Set(parseInput(ChosenMethods, methods))]
  const offered = declared.filter(name => notificationMethod(name))
  const unknown = wanted.filter(name => !offered.includes(name))
  if (unknown.length) throw forbidden({ key: 'notify.errors.notOffered', params: { methods: unknown.join(', ') } }, `Not a notification method this plugin offers: ${unknown.join(', ')}`)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const dropped = offered.filter(name => !wanted.includes(name))
    if (dropped.length) await tx.delete(notificationMethodChoices).where(and(eq(notificationMethodChoices.accountId, account), inArray(notificationMethodChoices.method, dropped)))
    if (wanted.length) await tx.insert(notificationMethodChoices).values(wanted.map(method => ({ accountId: account, method }))).onConflictDoNothing()
  })
  return notifyChoices(ctx, by)
}

// Found, downloaded and erased with the person, and deleted with their account (decision 0017 point 3).
registerAccountData({
  key: 'notification-methods',
  label: 'privacy.kinds.notificationMethods',
  find: own(async (db, accountIds) => (await db.select().from(notificationMethodChoices).where(inArray(notificationMethodChoices.accountId, [...accountIds])).orderBy(asc(notificationMethodChoices.chosenAt)))
    .map(row => ({ method: row.method, chosenAt: row.chosenAt.toISOString() }))),
  erase: own(async (db, accountIds) => (await db.delete(notificationMethodChoices).where(inArray(notificationMethodChoices.accountId, [...accountIds])).returning({ method: notificationMethodChoices.method })).length)
})
