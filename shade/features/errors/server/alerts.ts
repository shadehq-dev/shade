import { advisoryLock } from '../../../kernel/db'
import { registerCoreSchedule } from '../../../kernel/schedules/registry'
import { and, count, countDistinct, desc, eq, gt, gte, inArray, like, lte, not, or, sql, type SQL } from 'drizzle-orm'
import type * as z from 'zod'
import { withDb, type ServiceContext } from '../../../kernel/context'
import type { Database, DbOrTx } from '../../../kernel/db'
import { parseInput } from '../../../kernel/errors'
import { teamMembers } from '../../../kernel/identity/identity.sql'
import { assertCan } from '../../../kernel/permissions'
import type { BackgroundSchedule } from '../../../kernel/plugins/loader'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers'
import { auditLog, recordAudit } from '../../audit/server'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server'
import { readCapabilitySettings, writeCapabilitySettings } from '../../capabilities/server'
import { readSiteSettings } from '../../settings/server'
import { ALERT_RULES, UpdateAlertRulesInput, type AlertRule, type AlertRulesView, type SecurityAlert } from '../shared/errors'
import { errorLog, permissionRefusals, pluginRefusals, securityAlerts } from './errors.sql'
import { scrub } from './fingerprint'

/*
 * Security alerts (decision 0019): rules over what core already records (the audit log, the error log, the
 * permission refusals). A job checks them every minute; a rule that sees something raises an alert, listed on the
 * Errors screen and emailed to every active admin, at most once per rule per hour (repeats within the hour are counted
 * on the same alert). Admins switch rules on and off in Settings; every rule is on until switched off.
 */

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/** Failed sign-ins (`team.login-failed`) that make a burst: this many within the window, any accounts. */
export const FAILED_SIGN_IN_BURST = { count: 10, windowMs: 15 * MINUTE_MS }
/** Rate-limit refusals (`protection.rate-limited`, once per client and window) that count as repeated. */
export const RATE_LIMITED_REPEAT = { count: 3, windowMs: HOUR_MS }
/** Permission refusals by one account within an hour that make a surge. */
export const REFUSAL_SURGE = 20
/**
 * Permission refusals of one plugin acting as itself within an hour that make a surge (decision 0008): a plugin that
 * keeps trying what its `uses` leave out is broken, or is being pushed (anyone can call its public routes).
 */
export const PLUGIN_REFUSAL_SURGE = 10
/** An alert takes in repeats for this long, and only then can a rule raise (and email) another. */
export const ALERT_THROTTLE_MS = HOUR_MS

const SETTINGS_ROW = 'alerts'
/** Where the job keeps when it last looked, so every event is seen once. */
const CHECKED = 'alerts-checked'
const MAX_ITEMS = 10

/**
 * What a rule saw since the last check: how many events, lines describing them (English, no addresses) and the
 * accounts they are about (who did it, to whom), for the Personal data screen.
 */
export interface AlertFinding {
  count: number
  items: string[]
  actorIds: string[]
}

export type AlertCheck = (db: DbOrTx, since: Date, now: Date) => Promise<AlertFinding | null>

const line = (text: string) => scrub(text, 300)
/** How much of a server-side error's message an alert quotes. */
const QUOTED_MESSAGE = 120
/** At most this many accounts are kept on an alert. */
const MAX_ACTORS = 100

/** The account ids among `ids` (an audit entry's target may be anything), each once. */
const accountIds = (ids: readonly (string | null | undefined)[]) =>
  [...new Set(ids.flatMap(id => (id ? [normalizeUuid(id)] : []).filter((value): value is string => !!value)))].slice(0, MAX_ACTORS)

/** Audit entries matching `where` since the last check. */
const audited = (where: SQL): AlertCheck => async (db, since, now) => {
  const filter = and(where, gt(auditLog.createdAt, since), lte(auditLog.createdAt, now))
  const [total] = await db.select({ value: count() }).from(auditLog).where(filter)
  if (!total?.value) return null
  const rows = await db.select({ summary: auditLog.summary, actorName: auditLog.actorName }).from(auditLog).where(filter)
    .orderBy(desc(auditLog.createdAt)).limit(MAX_ITEMS)
  const people = await db.selectDistinct({ actorId: auditLog.actorId, targetType: auditLog.targetType, targetId: auditLog.targetId })
    .from(auditLog).where(filter).limit(MAX_ACTORS)
  return {
    count: total.value,
    items: rows.map(row => line(row.actorName ? `${row.summary} (by ${row.actorName})` : row.summary)),
    actorIds: accountIds(people.flatMap(row => [row.actorId, row.targetType === 'team-member' ? row.targetId : null]))
  }
}

/** A burst of `action` entries: at least `count` within the window, and at least one new since the last check. */
const burst = (action: string, limit: { count: number, windowMs: number }, describe: (total: number, distinct: number) => string, distinctOf: SQL): AlertCheck => async (db, since, now) => {
  const [recent] = await db.select({ value: count(), distinct: countDistinct(distinctOf) }).from(auditLog)
    .where(and(eq(auditLog.action, action), gt(auditLog.createdAt, new Date(now.getTime() - limit.windowMs)), lte(auditLog.createdAt, now)))
  if (!recent || recent.value < limit.count) return null
  const [fresh] = await db.select({ value: count() }).from(auditLog)
    .where(and(eq(auditLog.action, action), gt(auditLog.createdAt, since), lte(auditLog.createdAt, now)))
  if (!fresh?.value) return null
  // Nobody is named: the addresses tried are not in the alert.
  return { count: fresh.value, items: [describe(recent.value, recent.distinct)], actorIds: [] }
}

const RULES: Record<AlertRule, AlertCheck> = {
  'failed-sign-ins': burst('team.login-failed', FAILED_SIGN_IN_BURST,
    (total, accounts) => `${total} failed sign-ins in the last 15 minutes, for ${accounts} ${accounts === 1 ? 'account' : 'accounts'}`,
    sql`lower(${auditLog.meta}->>'email')`),
  'rate-limited': burst('protection.rate-limited', RATE_LIMITED_REPEAT,
    (total, routes) => `${total} clients refused for too many requests in the last hour, on ${routes} ${routes === 1 ? 'route' : 'routes'}`,
    sql`${auditLog.targetId}`),
  'new-token': audited(and(eq(auditLog.action, 'tokens.manage'), like(auditLog.summary, 'Created %'))!),
  // An approval or a revocation too (decision 0007 point 6): trusting code without a signature, or taking that back.
  'plugins': audited(inArray(auditLog.action, ['plugins.install', 'plugins.limit', 'plugins.approve', 'plugins.revoke'])),
  // A custom role created or changed; a team member created as an admin, whose role or custom role changed, or an admin
  // made active again.
  'admins': audited(or(
    inArray(auditLog.action, ['roles.create', 'roles.update']),
    and(eq(auditLog.action, 'team.manage'), or(
      sql`${auditLog.meta}->>'role' = 'admin'`,
      sql`${auditLog.meta}->'changes'->'role' is not null`,
      sql`${auditLog.meta}->'changes'->'customRole' is not null`,
      sql`(${auditLog.meta}->'changes'->'active'->>'to' = 'true' and exists (select 1 from ${teamMembers} where ${teamMembers.id}::text = ${auditLog.targetId} and ${teamMembers.role} = 'admin'))`
    ))
  )!),
  // A user given a role that lets its members give roles (decision 0011), as an admin role change is above.
  'user-roles': audited(and(
    eq(auditLog.action, 'users.roles'),
    sql`${auditLog.meta}->>'change' = 'give'`,
    sql`(${auditLog.meta}->>'canGive')::boolean is true`
  )!),
  'permission-refusals': async (db, since, now) => {
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    const rows = await db.select({ actorId: permissionRefusals.actorId, count: permissionRefusals.count, lastAction: permissionRefusals.lastAction, name: teamMembers.name, role: teamMembers.role })
      .from(permissionRefusals).leftJoin(teamMembers, eq(teamMembers.id, permissionRefusals.actorId))
      .where(and(eq(permissionRefusals.hour, hour), gte(permissionRefusals.count, REFUSAL_SURGE), gt(permissionRefusals.lastAt, since)))
      .orderBy(desc(permissionRefusals.count)).limit(MAX_ITEMS)
    if (!rows.length) return null
    return {
      count: rows.length,
      items: rows.map(row => line(`${row.count} refused actions this hour by ${row.name ? `${row.name} (${row.role})` : 'an account that no longer exists'}, the last one ${row.lastAction}`)),
      actorIds: accountIds(rows.map(row => row.actorId))
    }
  },
  // Counted by the plugin's name: a plugin's actor is no account (decision 0008).
  'plugin-refusals': async (db, since, now) => {
    const hour = new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS)
    const rows = await db.select({ plugin: pluginRefusals.plugin, count: pluginRefusals.count, lastAction: pluginRefusals.lastAction })
      .from(pluginRefusals)
      .where(and(eq(pluginRefusals.hour, hour), gte(pluginRefusals.count, PLUGIN_REFUSAL_SURGE), gt(pluginRefusals.lastAt, since)))
      .orderBy(desc(pluginRefusals.count)).limit(MAX_ITEMS)
    if (!rows.length) return null
    return {
      count: rows.length,
      items: rows.map(row => line(`${row.count} refused actions this hour by the plugin ${row.plugin} acting as itself, the last one ${row.lastAction}`)),
      actorIds: []
    }
  },
  // What a browser wrote (a site's visitors; a plugin's admin part in an editor's browser, decision 0019) is the
  // browser's text, or an attacker's: never quoted, only counted. A server-side error is quoted, scrubbed and cut short.
  'new-error': async (db, since, now) => {
    const filter = and(gt(errorLog.firstSeenAt, since), lte(errorLog.firstSeenAt, now))
    const browser = or(eq(errorLog.reported, 'browser'), eq(errorLog.source, 'site'))!
    const [total] = await db.select({
      value: count(),
      site: sql<number>`count(*) filter (where ${errorLog.source} = 'site')`.mapWith(Number),
      parts: sql<number>`count(*) filter (where ${errorLog.source} <> 'site' and ${errorLog.reported} = 'browser')`.mapWith(Number)
    }).from(errorLog).where(filter)
    if (!total?.value) return null
    const rows = await db.select({ source: errorLog.source, name: errorLog.name, message: errorLog.message }).from(errorLog)
      .where(and(filter, not(browser)))
      .orderBy(desc(errorLog.firstSeenAt)).limit(MAX_ITEMS)
    const items = rows.map(row => line(`${row.source}: ${row.name}: ${quote(row.message)}`))
    if (total.parts) items.unshift(`plugins' admin parts: ${total.parts} new ${total.parts === 1 ? 'error' : 'errors'} reported from the team's browsers, see Errors in the admin`)
    if (total.site) items.unshift(`site: ${total.site} new browser ${total.site === 1 ? 'error' : 'errors'}, see Errors in the admin`)
    return { count: total.value, items: items.slice(0, MAX_ITEMS), actorIds: [] }
  },
  // Raised by the plugins' health checks on the worker (`raiseAlert`), which know how long a plugin has been unhealthy.
  'plugin-health': async () => null
}

/** A server-side error's message as an alert quotes it: scrubbed, at most QUOTED_MESSAGE characters. */
function quote(message: string): string {
  const clean = scrub(message, Number.MAX_SAFE_INTEGER).replace(/\s+/g, ' ').trim()
  return clean.length > QUOTED_MESSAGE ? `${clean.slice(0, QUOTED_MESSAGE - 1)}…` : clean
}

/** Which rules are on: every rule, unless an admin switched it off. */
async function switches(db: DbOrTx): Promise<Record<AlertRule, boolean>> {
  const stored = (await readCapabilitySettings(db, SETTINGS_ROW)).settings.rules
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
 * Switches alert rules on or off. Permission `errors.manage` (admins only, never a read token). Audit
 * `settings.update` on the `alerts` service, with what changed. A rule switched off is emailed to every active admin
 * (after the change is stored), so one admin cannot silence the alerts without the others knowing.
 */
export async function updateAlertRules(ctx: ServiceContext, input: z.input<typeof UpdateAlertRulesInput>): Promise<AlertRulesView> {
  assertCan(ctx.actor, 'errors.manage')
  const { rules } = parseInput(UpdateAlertRulesInput, input)
  const changed = await ctx.db.transaction(async (tx) => {
    const before = await switches(tx)
    const changes = (Object.entries(rules) as [AlertRule, boolean][]).filter(([rule, on]) => before[rule] !== on)
    if (!changes.length) return changes
    await writeCapabilitySettings(tx, ctx, SETTINGS_ROW, { rules: { ...before, ...rules } }, {})
    await recordAudit(tx, ctx, {
      action: 'settings.update',
      targetType: 'service',
      targetId: SETTINGS_ROW,
      summary: `Changed the security alerts: ${changes.map(([rule, on]) => `${rule} ${on ? 'on' : 'off'}`).join(', ')}`,
      meta: { changed: Object.fromEntries(changes) }
    })
    return changes
  })
  const off = changed.filter(([, on]) => !on).map(([rule]) => rule)
  if (off.length) {
    const by = ctx.actor.name || 'an admin'
    await emailAdmins(ctx, 'switched-off', words => ({ title: words.switchedOff, items: off.map(rule => line(words.switchedOffBy(words.titles[rule], by))) }))
  }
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
      'plugins': 'A plugin was installed, approved, revoked or stopped',
      'admins': 'A new admin or a role change',
      'user-roles': 'A user was given a role that gives roles',
      'permission-refusals': 'Many refused actions by one account',
      'plugin-refusals': 'Many refused actions by one plugin',
      'new-error': 'A new error',
      'plugin-health': 'A plugin needs attention'
    } satisfies Record<AlertRule, string>,
    switchedOff: 'Security alerts were switched off',
    switchedOffBy: (rule: string, by: string) => `${rule}: switched off by ${by}`,
    subject: (site: string, title: string) => `${site}: ${title}`,
    footer: 'You get at most one email per kind of alert per hour. Every alert is listed under Errors in your SHADE admin; switch alerts on or off under Settings.'
  },
  nl: {
    titles: {
      'failed-sign-ins': 'Veel mislukte aanmeldingen',
      'rate-limited': 'Herhaaldelijk geweigerd wegens te veel verzoeken',
      'new-token': 'Een nieuw API-token',
      'plugins': 'Een plugin is geïnstalleerd, goedgekeurd, ingetrokken of gestopt',
      'admins': 'Een nieuwe beheerder of een rolwijziging',
      'user-roles': 'Een gebruiker kreeg een rol die rollen geeft',
      'permission-refusals': 'Veel geweigerde acties door één account',
      'plugin-refusals': 'Veel geweigerde acties door één plugin',
      'new-error': 'Een nieuwe fout',
      'plugin-health': 'Een plugin vraagt aandacht'
    } satisfies Record<AlertRule, string>,
    switchedOff: 'Beveiligingsmeldingen zijn uitgezet',
    switchedOffBy: (rule: string, by: string) => `${rule}: uitgezet door ${by}`,
    subject: (site: string, title: string) => `${site}: ${title}`,
    footer: 'Je krijgt hooguit één e-mail per soort melding per uur. Alle meldingen staan onder Fouten in je SHADE-beheer; zet ze aan of uit onder Instellingen.'
  }
}

type Words = (typeof WORDS)['en']

/**
 * Emails every active admin, in their own admin language: a title and lines (`compose`). True when it went out.
 * Never throws.
 */
async function emailAdmins(ctx: ServiceContext, what: string, compose: (words: Words) => { title: string, items: string[] }): Promise<boolean> {
  try {
    if (!await isEmailConfigured(ctx.db)) return false
    const admins = await ctx.db.select({ email: teamMembers.email }).from(teamMembers).where(and(eq(teamMembers.role, 'admin'), eq(teamMembers.active, true)))
    if (!admins.length) return false
    const { siteName } = await readSiteSettings(ctx.db)
    for (const { language, to } of await languageGroups(ctx.db, admins.map(admin => admin.email))) {
      const words = WORDS[language]
      const { title, items } = compose(words)
      await sendEmail(ctx, { to, subject: words.subject(siteName || 'SHADE', title), text: [title, '', ...items.map(item => `- ${item}`), '', words.footer].join('\n') }, { source: 'alerts' })
    }
    return true
  } catch (error) {
    console.error(`[alerts] could not email the ${what} alert`, error)
    return false
  }
}

/**
 * Raises an alert, or adds to the rule's alert of the last hour, inside the check's transaction. Only a new alert is
 * audited (`errors.alert`) and, once the check committed, emailed. Returns the alert's id and whether it is new.
 */
async function raise(tx: DbOrTx, ctx: ServiceContext, rule: AlertRule, finding: AlertFinding, now: Date): Promise<{ id: string, raised: boolean }> {
  // One check of a rule at a time, so two processes never raise the same alert twice.
  await advisoryLock(tx, `alert:${rule}`)
  const [open] = await tx.select().from(securityAlerts)
    .where(and(eq(securityAlerts.rule, rule), gt(securityAlerts.firstAt, new Date(now.getTime() - ALERT_THROTTLE_MS))))
    .orderBy(desc(securityAlerts.firstAt)).limit(1)
  if (open) {
    await tx.update(securityAlerts)
      .set({
        count: open.count + finding.count,
        lastAt: now,
        items: [...new Set([...finding.items, ...open.items])].slice(0, MAX_ITEMS),
        actorIds: [...new Set([...open.actorIds, ...finding.actorIds])].slice(0, MAX_ACTORS)
      })
      .where(eq(securityAlerts.id, open.id))
    return { id: open.id, raised: false }
  }
  const [row] = await tx.insert(securityAlerts)
    .values({ rule, count: finding.count, items: finding.items.slice(0, MAX_ITEMS), actorIds: finding.actorIds.slice(0, MAX_ACTORS), firstAt: now, lastAt: now })
    .returning({ id: securityAlerts.id })
  await recordAudit(tx, ctx, {
    action: 'errors.alert',
    targetType: 'alert',
    targetId: row!.id,
    summary: `Security alert: ${WORDS.en.titles[rule]}`,
    meta: { rule, count: finding.count }
  })
  return { id: row!.id, raised: true }
}

/** Replaces rules, for tests only (a rule that fails). */
export interface CheckAlertsOptions {
  rules?: Partial<Record<AlertRule, AlertCheck>>
}

/**
 * Runs every rule that is on over what happened since the last check (the `errors.alerts` job, every minute, as the
 * system). Needs `errors.read`. One transaction: each rule runs in its own savepoint, so a rule that fails is reported
 * and rolled back alone while the others and the mark of what was checked still commit. Emails go out only after
 * that commit, so an alert is never emailed twice because a later step failed. Returns the rules that raised a new
 * alert.
 */
export async function checkAlerts(ctx: ServiceContext, now = new Date(), options: CheckAlertsOptions = {}): Promise<AlertRule[]> {
  assertCan(ctx.actor, 'errors.read')
  const rules: Record<AlertRule, AlertCheck> = { ...RULES, ...options.rules }
  const raised = await ctx.db.transaction(async (tx) => {
    const checked = (await readCapabilitySettings(tx, CHECKED)).settings.at
    const since = typeof checked === 'string' && !Number.isNaN(Date.parse(checked)) ? new Date(checked) : new Date(now.getTime() - ALERTS_INTERVAL_MS)
    const on = await switches(tx)
    const found: { rule: AlertRule, finding: AlertFinding, id: string }[] = []
    for (const rule of ALERT_RULES) {
      if (!on[rule]) continue
      try {
        const alert = await tx.transaction(async (savepoint) => {
          const finding = await rules[rule](savepoint, since, now)
          return finding?.count ? { finding, ...await raise(savepoint, ctx, rule, finding, now) } : null
        })
        if (alert?.raised) found.push({ rule, finding: alert.finding, id: alert.id })
      } catch (error) {
        console.error(`[alerts] the ${rule} rule failed`, error)
      }
    }
    await writeCapabilitySettings(tx, ctx, CHECKED, { at: now.toISOString() }, {})
    return found
  })
  for (const { rule, finding, id } of raised) {
    if (!await emailAdmins(ctx, rule, words => ({ title: words.titles[rule], items: finding.items }))) continue
    await ctx.db.update(securityAlerts).set({ emailedAt: new Date() }).where(eq(securityAlerts.id, id))
      .catch((error: unknown) => console.error(`[alerts] could not mark the ${rule} alert as emailed`, error))
  }
  return raised.map(alert => alert.rule)
}

/**
 * Raises an alert for `rule` from outside the rules' own checks, when it is on: the plugins' health checks raise
 * `plugin-health` (decision 0010 point 23), since only they know how long a plugin has been unhealthy. Throttled,
 * audited and emailed as a rule's alert is. Returns whether a new alert was raised. Needs `errors.read`.
 */
export async function raiseAlert(ctx: ServiceContext, rule: AlertRule, finding: AlertFinding, now = new Date()): Promise<boolean> {
  assertCan(ctx.actor, 'errors.read')
  if (!finding.count) return false
  const alert = await ctx.db.transaction(async (tx) => {
    if (!(await switches(tx))[rule]) return null
    return raise(tx, ctx, rule, { ...finding, items: finding.items.map(line) }, now)
  })
  if (!alert?.raised) return false
  if (await emailAdmins(ctx, rule, words => ({ title: words.titles[rule], items: finding.items.map(line) }))) {
    await ctx.db.update(securityAlerts).set({ emailedAt: new Date() }).where(eq(securityAlerts.id, alert.id))
      .catch((error: unknown) => console.error(`[alerts] could not mark the ${rule} alert as emailed`, error))
  }
  return true
}

/** How often the job checks the rules. */
export const ALERTS_INTERVAL_MS = 60_000

/**
 * The job that checks the alert rules: started with the other schedules, on the worker container role only. It checks
 * on `db` (the API's own pool), not on the scheduler's transaction for the run: the check commits by itself before its
 * emails go out.
 */
export function alertsSchedule(db: Database): BackgroundSchedule {
  return {
    name: 'errors.alerts',
    intervalMs: ALERTS_INTERVAL_MS,
    run: async (ctx: ServiceContext): Promise<void> => {
      await checkAlerts(withDb(ctx, db))
    }
  }
}

// The worker runs it with core's other schedules, on the API's own pool (`coreSchedules`).
registerCoreSchedule(({ db }) => alertsSchedule(db))
