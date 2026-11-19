import { and, asc, eq, inArray } from 'drizzle-orm'
import * as z from 'zod'
import { requestUserOf, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { forbidden, parseInput } from '../../../kernel/errors.ts'
import { requirePluginCapability } from '../../../kernel/plugins/capabilities/index.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { registerAccountData } from '../../privacy/server/index.ts'
import { METHOD_NAME, isMethodReady, notificationMethod } from './methods.ts'
import { notificationMethodChoices } from './preferences.sql.ts'

/*
 * A person's own choice of notification methods (decision 0049 point 9.6), kept with their user account. Choosing a notification method
 * is their opt-in to it; a person who chose nothing gets email. Only the signed-in user of the request a plugin's user
 * route serves reads or changes their own choice (as `assignUserRole`, decision 0011): never an id a plugin took from a
 * body, a schedule or a public route, so a plugin cannot opt someone into a notification method, nor spoof their choice.
 */

/** A notification method a plugin offers a person, and whether they chose it. */
export interface NotificationMethodChoice {
  /** `email`. */
  name: string
  /** The person chose it (email also when they chose nothing). */
  chosen: boolean
  /** Its provider is set up and on now; one that isn't falls back to email. */
  ready: boolean
}

const ChosenMethods = z.array(z.string().regex(METHOD_NAME)).max(5)

/** The plugin, its declared notification methods, and the request's signed-in user (`by`, its `request.user`). */
async function ownChoice(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<{ declared: string[], user: string }> {
  const { params } = await requirePluginCapability(ctx, 'notify', () => forbidden({ key: 'notify.errors.pluginsOwn' }, 'Notifications are a plugin\'s own: use the context SHADE gave the plugin\'s code'))
  const user = normalizeUuid(by?.id ?? '')
  if (!user) throw forbidden({ key: 'notify.errors.signedInOnly' }, 'Only a signed-in user chooses their notification methods')
  if (normalizeUuid(requestUserOf(ctx) ?? '') !== user) throw forbidden({ key: 'notify.errors.requestUserOnly' }, 'Only the signed-in user of this request chooses their notification methods')
  return { declared: declaredMethods(params), user }
}

/** The notification methods a plugin's `notify` capability declares (none for core's own contexts). */
export function declaredMethods(params: Record<string, unknown> | null): string[] {
  const methods = params?.['methods']
  return Array.isArray(methods) ? methods.filter((name): name is string => typeof name === 'string') : []
}

/** The notification methods the accounts of this address chose, in the order chosen; none means email. */
export async function chosenMethodsOf(db: DbOrTx, accountIds: readonly string[]): Promise<string[]> {
  if (!accountIds.length) return []
  const rows = await db.select({ method: notificationMethodChoices.method }).from(notificationMethodChoices)
    .where(inArray(notificationMethodChoices.userId, [...accountIds])).orderBy(asc(notificationMethodChoices.chosenAt), asc(notificationMethodChoices.method))
  return [...new Set(rows.map(row => row.method))]
}

/**
 * The notification methods this plugin offers the signed-in user of the request, each with whether they chose it and whether it
 * works now. Only in the plugin's user route, for `request.user`.
 */
export async function notifyChoices(ctx: ServiceContext, by: { id: string } | null | undefined): Promise<NotificationMethodChoice[]> {
  const { declared, user } = await ownChoice(ctx, by)
  const chosen = await chosenMethodsOf(ctx.db, [user])
  const offered = declared.filter(name => notificationMethod(name))
  return Promise.all(offered.map(async name => ({
    name,
    chosen: chosen.length ? chosen.includes(name) : name === 'email',
    ready: await isMethodReady(ctx.db, name)
  })))
}

/**
 * Saves the signed-in user's choice among the notification methods this plugin offers: those in `methods` are chosen (their opt-in,
 * with its time; one chosen before keeps its time), the plugin's other notification methods are not. Notification methods other plugins offer
 * stay as the person chose them. A notification method the plugin does not declare, or that no provider gives, is refused.
 */
export async function chooseNotificationMethods(ctx: ServiceContext, by: { id: string } | null | undefined, methods: readonly string[]): Promise<NotificationMethodChoice[]> {
  const { declared, user } = await ownChoice(ctx, by)
  const wanted = [...new Set(parseInput(ChosenMethods, methods))]
  const offered = declared.filter(name => notificationMethod(name))
  const unknown = wanted.filter(name => !offered.includes(name))
  if (unknown.length) throw forbidden({ key: 'notify.errors.notOffered', params: { methods: unknown.join(', ') } }, `Not a notification method this plugin offers: ${unknown.join(', ')}`)
  await ctx.db.transaction(async (tx) => {
    const dropped = offered.filter(name => !wanted.includes(name))
    if (dropped.length) await tx.delete(notificationMethodChoices).where(and(eq(notificationMethodChoices.userId, user), inArray(notificationMethodChoices.method, dropped)))
    if (wanted.length) await tx.insert(notificationMethodChoices).values(wanted.map(method => ({ userId: user, method }))).onConflictDoNothing()
  })
  return notifyChoices(ctx, by)
}

// Found, downloaded and erased with the person, and deleted with their account (decision 0018 point 3).
registerAccountData({
  key: 'notification-methods',
  label: 'privacy.kinds.notificationMethods',
  find: async (db, accountIds) => (await db.select().from(notificationMethodChoices).where(inArray(notificationMethodChoices.userId, [...accountIds])).orderBy(asc(notificationMethodChoices.chosenAt)))
    .map(row => ({ method: row.method, chosenAt: row.chosenAt.toISOString() })),
  erase: async (db, accountIds) => (await db.delete(notificationMethodChoices).where(inArray(notificationMethodChoices.userId, [...accountIds])).returning({ method: notificationMethodChoices.method })).length
})
