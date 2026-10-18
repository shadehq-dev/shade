import { and, count, countDistinct, desc, eq, gt, gte, inArray, like, lte, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import type { DbOrTx } from '../../../platform/db'
import { parseInput } from '../../../platform/errors'
import { users } from '../../../platform/identity/identity.sql'
import { assertCan } from '../../../platform/permissions'
import { toIso } from '../../../platform/service-helpers'
import { auditLog, recordAudit } from '../../audit/server'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server'
import { readServiceSettings, writeServiceSettings } from '../../services/server'
import { readSiteSettings } from '../../settings/server'
import { ALERT_RULES, UpdateAlertRulesInput, type AlertRule, type AlertRulesView, type SecurityAlert } from '../shared/errors'
import { errorLog, permissionRefusals, securityAlerts } from './errors.sql'
import { scrub } from './fingerprint'

/*
 * Security alerts (decision 0054): rules over what core already records (the audit log, the error log, the
 * permission refusals). A job checks them every minute; a rule that sees something raises an alert, listed on the
 * Errors screen and emailed to every active admin, at most once per rule per hour (repeats within the hour are counted
 * on the same alert). Admins switch rules on and off in Settings; every rule is on until switched off.
 */

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/** Failed sign-ins (`users.login-failed`) that make a burst: this many within the window, any accounts. */
export const FAILED_SIGN_IN_BURST = { count: 10, windowMs: 15 * MINUTE_MS }
/** Rate-limit refusals (`protection.rate-limited`, once per client and window) that count as repeated. */
export const RATE_LIMITED_REPEAT = { count: 3, windowMs: HOUR_MS }
/** Permission refusals by one account within an hour that make a surge. */
export const REFUSAL_SURGE = 20
/** An alert takes in repeats for this long, and only then can a rule raise (and email) another. */
export const ALERT_THROTTLE_MS = HOUR_MS

const SERVICE = 'alerts'
/** Where the job keeps when it last looked, so every event is seen once. */
const CHECKED = 'alerts-checked'
const MAX_ITEMS = 10

/** What a rule saw since the last check: how many events, and lines describing them (English, no addresses). */
interface Finding {
  count: number
  items: string[]
}

type Rule = (db: DbOrTx, since: Date, now: Date) => Promise<Finding | null>

const line = (text: string) => scrub(text, 300)

/** Audit entries matching `where` since the last check. */
const audited = (where: SQL): Rule => async (db, since, now) => {
  const filter = and(where, gt(auditLog.createdAt, since), lte(auditLog.createdAt, now))
  const [total] = await db.select({ value: count() }).from(auditLog).where(filter)
  if (!total?.value) return null
  const rows = await db.select({ summary: auditLog.summary, actorName: auditLog.actorName }).from(auditLog).where(filter)
    .orderBy(desc(auditLog.createdAt)).limit(MAX_ITEMS)
  return { count: total.value, items: rows.map(row => line(row.actorName ? `${row.summary} (by ${row.actorName})` : row.summary)) }
}

/** A burst of `action` entries: at least `count` within the window, and at least one new since the last check. */
const burst = (action: string, limit: { count: number, windowMs: number }, describe: (total: number, distinct: number) => string, distinctOf: SQL): Rule => async (db, since, now) => {
  const [recent] = await db.select({ value: count(), distinct: countDistinct(distinctOf) }).from(auditLog)
    .where(and(eq(auditLog.action, action), gt(auditLog.createdAt, new Date(now.getTime() - limit.windowMs)), lte(auditLog.createdAt, now)))
  if (!recent || recent.value < limit.count) return null
  const [fresh] = await db.select({ value: count() }).from(auditLog)
    .where(and(eq(auditLog.action, action), gt(auditLog.createdAt, since), lte(auditLog.createdAt, now)))
  if (!fresh?.value) return null
  return { count: fresh.value, items: [describe(recent.value, recent.distinct)] }
}

const RULES: Record<AlertRule, Rule> = {
  'failed-sign-ins': burst('users.login-failed', FAILED_SIGN_IN_BURST,
    (total, accounts) => `${total} failed sign-ins in the last 15 minutes, for ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`,
    sql`lower(${auditLog.meta}->>'email')`),
  'rate-limited': burst('protection.rate-limited', RATE_LIMITED_REPEAT,
    (total, routes) => `${total} clients refused for too many requests in the last hour, on ${routes} ${routes === 1 ? 'route' : 'routes'}`,
    sql`${auditLog.targetId}`),
  'new-token': audited(and(eq(auditLog.action, 'tokens.manage'), like(auditLog.summary, 'Created %'))!),
  'plugins': audited(inArray(auditLog.action, ['plugins.install', 'plugins.limit'])),
  // A user created as an admin, or a user whose role or custom role changed.
  'admins': audited(and(eq(auditLog.action, 'users.manage'), or(
    sql`${auditLog.meta}->>'role' = 'admin'`,
    sql`${auditLog.meta}->'changes'->'role' is not null`,
    sql`${auditLog.meta}->'changes'->'customRole' is not null`
  ))!),
  'permission-refusals': async (db, since, now) => {
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    const rows = await db.select({ count: permissionRefusals.count, lastAction: permissionRefusals.lastAction, name: users.name, role: users.role })
      .from(permissionRefusals).leftJoin(users, eq(users.id, permissionRefusals.actorId))
      .where(and(eq(permissionRefusals.hour, hour), gte(permissionRefusals.count, REFUSAL_SURGE), gt(permissionRefusals.lastAt, since)))
      .orderBy(desc(permissionRefusals.count)).limit(MAX_ITEMS)
    if (!rows.length) return null
    return { count: rows.length, items: rows.map(row => line(`${row.count} refused actions this hour by ${row.name ? `${row.name} (${row.role})` : 'an account that no longer exists'}, the last one ${row.lastAction}`)) }
  },
  'new-error': async (db, since, now) => {
    const filter = and(gt(errorLog.firstSeenAt, since), lte(errorLog.firstSeenAt, now))
    const [total] = await db.select({ value: count() }).from(errorLog).where(filter)
    if (!total?.value) return null
    const rows = await db.select({ source: errorLog.source, name: errorLog.name, message: errorLog.message }).from(errorLog).where(filter)
      .orderBy(desc(errorLog.firstSeenAt)).limit(MAX_ITEMS)
    return { count: total.value, items: rows.map(row => line(`${row.source}: ${row.name}: ${row.message}`)) }
  }
}

/** Which rules are on: every rule, unless an admin switched it off. */
async function switches(db: DbOrTx): Promise<Record<AlertRule, boolean>> {
  const stored = (await readServiceSettings(db, SERVICE)).settings.rules
  const rules = stored && typeof stored === 'object' ? stored as Partial<Record<AlertRule, unknown>> : {}
  return Object.fromEntries(ALERT_RULES.map(rule => [rule, rules[rule] !== false])) as Record<AlertRule, boolean>
}

/** The alert rules and whether each is on. Permission `errors.read`. */
export async function getAlertRules(ctx: ServiceContext): Promise<AlertRulesView> {
  assertCan(ctx.actor, 'errors.read')
  const on = await switches(ctx.db)
  return { rules: ALERT_RULES.map(rule => ({ rule, on: on[rule] })), emailConfigured: await isEmailConfigured(ctx.db) }
}

/**
 * Switches alert rules on or off. Needs `errors.read` and `settings.update` (admins only). Audit `settings.update` on
 * the `alerts` service, with what changed.
 */
export async function updateAlertRules(ctx: ServiceContext, input: z.input<typeof UpdateAlertRulesInput>): Promise<AlertRulesView> {
  assertCan(ctx.actor, 'errors.read')
  assertCan(ctx.actor, 'settings.update')
  const { rules } = parseInput(UpdateAlertRulesInput, input)
  await ctx.db.transaction(async (tx) => {
    const before = await switches(tx)
    const changed = (Object.entries(rules) as [AlertRule, boolean][]).filter(([rule, on]) => before[rule] !== on)
    if (!changed.length) return
    await writeServiceSettings(tx, ctx, SERVICE, { rules: { ...before, ...rules } }, {})
    await recordAudit(tx, ctx, {
      action: 'settings.update',
      targetType: 'service',
      targetId: SERVICE,
      summary: `Changed the security alerts: ${changed.map(([rule, on]) => `${rule} ${on ? 'on' : 'off'}`).join(', ')}`,
      meta: { changed: Object.fromEntries(changed) }
    })
  })
  return getAlertRules(ctx)
}

function toAlert(row: typeof securityAlerts.$inferSelect): SecurityAlert {
  return {
    id: row.id,
    rule: row.rule as AlertRule,
    count: row.count,
    items: row.items,
    firstAt: toIso(row.firstAt),
    lastAt: toIso(row.lastAt),
    emailedAt: row.emailedAt ? toIso(row.emailedAt) : null
  }
}

/** The latest alerts, newest first (at most 50). Permission `errors.read`. */
export async function listAlerts(ctx: ServiceContext): Promise<SecurityAlert[]> {
  assertCan(ctx.actor, 'errors.read')
  const rows = await ctx.db.select().from(securityAlerts).orderBy(desc(securityAlerts.lastAt), desc(securityAlerts.id)).limit(50)
  return rows.map(toAlert)
}

const WORDS = {
  en: {
    titles: {
      'failed-sign-ins': 'Many failed sign-ins',
      'rate-limited': 'Repeated refusals for too many requests',
      'new-token': 'A new API token',
      'plugins': 'A plugin was installed or stopped',
      'admins': 'A new admin or a role change',
      'permission-refusals': 'Many refused actions by one account',
      'new-error': 'A new error'
    } satisfies Record<AlertRule, string>,
    subject: (site: string, title: string) => `${site}: ${title}`,
    footer: 'You get at most one email per kind of alert per hour. Every alert is listed under Errors in your SHADE admin; switch alerts on or off under Settings.'
  },
  nl: {
    titles: {
      'failed-sign-ins': 'Veel mislukte aanmeldingen',
      'rate-limited': 'Herhaaldelijk geweigerd wegens te veel verzoeken',
      'new-token': 'Een nieuw API-token',
      'plugins': 'Een plugin is geïnstalleerd of gestopt',
      'admins': 'Een nieuwe beheerder of een rolwijziging',
      'permission-refusals': 'Veel geweigerde acties door één account',
      'new-error': 'Een nieuwe fout'
    } satisfies Record<AlertRule, string>,
    subject: (site: string, title: string) => `${site}: ${title}`,
    footer: 'Je krijgt hooguit één e-mail per soort melding per uur. Alle meldingen staan onder Fouten in je SHADE-beheer; zet ze aan of uit onder Instellingen.'
  }
}

/** Emails the alert to every active admin, in their own admin language. True when it went out. Never throws. */
async function emailAdmins(ctx: ServiceContext, rule: AlertRule, finding: Finding): Promise<boolean> {
  try {
    if (!await isEmailConfigured(ctx.db)) return false
    const admins = await ctx.db.select({ email: users.email }).from(users).where(and(eq(users.role, 'admin'), eq(users.active, true)))
    if (!admins.length) return false
    const { siteName } = await readSiteSettings(ctx.db)
    for (const { language, to } of await languageGroups(ctx.db, admins.map(admin => admin.email))) {
      const words = WORDS[language]
      const title = words.titles[rule]
      await sendEmail(ctx, { to, subject: words.subject(siteName || 'SHADE', title), text: [title, '', ...finding.items.map(item => `- ${item}`), '', words.footer].join('\n') }, 'alerts')
    }
    return true
  } catch (error) {
    console.error(`[alerts] could not email the ${rule} alert`, error)
    return false
  }
}

/**
 * Raises an alert, or adds to the rule's alert of the last hour. Only a new alert is emailed and audited
 * (`errors.alert`). Returns the alert and whether it is new.
 */
async function raise(ctx: ServiceContext, rule: AlertRule, finding: Finding, now: Date): Promise<{ alert: SecurityAlert, raised: boolean }> {
  const result = await ctx.db.transaction(async (tx) => {
    // One check of a rule at a time, so two processes never raise the same alert twice.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`shade:alert:${rule}`}))`)
    const [open] = await tx.select().from(securityAlerts)
      .where(and(eq(securityAlerts.rule, rule), gt(securityAlerts.firstAt, new Date(now.getTime() - ALERT_THROTTLE_MS))))
      .orderBy(desc(securityAlerts.firstAt)).limit(1)
    if (open) {
      const [row] = await tx.update(securityAlerts)
        .set({ count: open.count + finding.count, lastAt: now, items: [...new Set([...finding.items, ...open.items])].slice(0, MAX_ITEMS) })
        .where(eq(securityAlerts.id, open.id)).returning()
      return { row: row!, raised: false }
    }
    const [row] = await tx.insert(securityAlerts).values({ rule, count: finding.count, items: finding.items.slice(0, MAX_ITEMS), firstAt: now, lastAt: now }).returning()
    await recordAudit(tx, ctx, {
      action: 'errors.alert',
      targetType: 'alert',
      targetId: row!.id,
      summary: `Security alert: ${WORDS.en.titles[rule]}`,
      meta: { rule, count: finding.count }
    })
    return { row: row!, raised: true }
  })
  if (!result.raised) return { alert: toAlert(result.row), raised: false }
  if (await emailAdmins(ctx, rule, finding)) {
    const [row] = await ctx.db.update(securityAlerts).set({ emailedAt: new Date() }).where(eq(securityAlerts.id, result.row.id)).returning()
    return { alert: toAlert(row ?? result.row), raised: true }
  }
  return { alert: toAlert(result.row), raised: true }
}

/**
 * Runs every rule that is on over what happened since the last check (the `errors.alerts` job, every minute, as the
 * system). Needs `errors.read`. A rule that fails is reported and skipped; the others still run. Returns the rules
 * that raised a new alert.
 */
export async function checkAlerts(ctx: ServiceContext, now = new Date()): Promise<AlertRule[]> {
  assertCan(ctx.actor, 'errors.read')
  const checked = (await readServiceSettings(ctx.db, CHECKED)).settings.at
  const since = typeof checked === 'string' && !Number.isNaN(Date.parse(checked)) ? new Date(checked) : new Date(now.getTime() - ALERTS_JOB.intervalMs)
  const on = await switches(ctx.db)
  const raised: AlertRule[] = []
  for (const rule of ALERT_RULES) {
    if (!on[rule]) continue
    try {
      const finding = await RULES[rule](ctx.db, since, now)
      if (finding?.count && (await raise(ctx, rule, finding, now)).raised) raised.push(rule)
    } catch (error) {
      console.error(`[alerts] the ${rule} rule failed`, error)
    }
  }
  await ctx.db.transaction(tx => writeServiceSettings(tx, ctx, CHECKED, { at: now.toISOString() }, {}))
  return raised
}

/** The job that checks the alert rules: started with the other jobs, on the API's admin role only. */
export const ALERTS_JOB = {
  name: 'errors.alerts',
  intervalMs: 60_000,
  run: async (ctx: ServiceContext): Promise<void> => {
    await checkAlerts(ctx)
  }
}

