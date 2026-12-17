import { advisoryLock } from '../../../../kernel/db/index.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { createRegistry } from '../../../../kernel/registry.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { and, count, desc, eq, gt, lte, not, or, sql } from 'drizzle-orm'
import type * as z from 'zod'
import { systemContext, withDb, type ServiceContext, inTransaction } from '../../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../../kernel/db/index.ts'
import { INVALID_INPUT, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { BackgroundSchedule } from '../../../../kernel/modules/loader.ts'
import { normalizeUuid, toIso } from '../../../../kernel/service-helpers.ts'
import { countAuditEntries, findAuditEntries, findAuditSubjects, type AuditDistinct, type AuditFilter } from '../../../audit/audit/server/index.ts'
import { composeEmail, isEmailConfigured, languageGroups, sendEmail, watchedSuppressionsSince } from '../../../../modules/email/email/server/index.ts'
import { limitsToAlert } from '../../../../modules/operations/limits/server/index.ts'
import type { LimitName } from '../../../../modules/operations/limits/shared/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { fittingLanguage } from '../../../../kernel/languages.ts'
import { UpdateAlertRulesInput, type AlertRuleText, type AlertRulesView, type SecurityAlert } from '../shared/errors.ts'
import { errorLog, securityAlerts } from './errors.sql.ts'
import { securityAlertChecks, securityAlertRules } from './alert-settings.sql.ts'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { scrub } from './fingerprint.ts'
import { teamPeople } from './team-people.ts'
import { log } from '../../../../kernel/log.ts'
import { listBreakers } from '../../../../kernel/breaker.ts'
import { db, own } from './data.ts'

/*
 * Security alerts (decision 0018): rules over what core already records (the audit log, the error log, the
 * permission refusals). Each rule is registered by the part whose records it reads (`registerAlertRule`), with its
 * title and help in both admin languages: the list of rules is what the parts registered (plan F2c). A job checks the
 * `checked` rules every minute; a `raised` rule is raised from outside (`raiseAlert`). An alert is listed on the Errors
 * screen and emailed to every active admin, at most once per rule per hour (repeats within the hour are counted on the
 * same alert). Admins switch rules on and off in Settings; every rule is on until switched off.
 */

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/** Failed sign-ins (`team.login-failed`) that make a burst: this many within the window, any accounts. */
export const FAILED_SIGN_IN_BURST = { count: 10, windowMs: 15 * MINUTE_MS }
/** An alert takes in repeats for this long, and only then can a rule raise (and email) another. */
export const ALERT_THROTTLE_MS = HOUR_MS

/** The audit target of a change to the rules' switches (`security_alert_rules`). */
const SETTINGS_TARGET = 'alerts'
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

/** A line of an alert: scrubbed, at most 300 characters. */
export const line = (text: string) => scrub(text, 300)
/** How much of a server-side error's message an alert quotes. */
const QUOTED_MESSAGE = 120
/** At most this many accounts are kept on an alert. */
const MAX_ACTORS = 100

/** The account ids among `ids` (an audit entry's target may be anything), each once, at most 100. */
export const accountIds = (ids: readonly (string | null | undefined)[]) =>
  [...new Set(ids.flatMap(id => (id ? [normalizeUuid(id)] : []).filter((value): value is string => !!value)))].slice(0, MAX_ACTORS)

/** Which audit entries a rule is about: fixed, or worked out by the rule when it runs (it may ask its own part first). */
export type AlertFilter = AuditFilter | ((db: DbOrTx) => Promise<AuditFilter>)

/** Audit entries matching `what` since the last check. */
export const audited = (what: AlertFilter): AlertCheck => async (db, since, now) => {
  const query = { filter: typeof what === 'function' ? await what(db) : what, after: since, until: now }
  const { total } = await countAuditEntries({ db }, query)
  if (!total) return null
  const rows = await findAuditEntries({ db }, query, MAX_ITEMS)
  const people = await findAuditSubjects({ db }, query, MAX_ACTORS)
  return {
    count: total,
    items: rows.map(row => line(row.actorName ? `${row.summary} (by ${row.actorName})` : row.summary)),
    actorIds: accountIds(people.flatMap(row => [row.actorId, row.targetType === 'team-member' ? row.targetId : null]))
  }
}

/** A burst of `action` entries: at least `count` within the window, and at least one new since the last check. */
export const burst = (action: string, limit: { count: number, windowMs: number }, describe: (total: number, distinct: number) => string, distinctBy: AuditDistinct): AlertCheck => async (db, since, now) => {
  const filter = { action }
  const recent = await countAuditEntries({ db }, { filter, after: new Date(now.getTime() - limit.windowMs), until: now }, distinctBy)
  if (recent.total < limit.count) return null
  const fresh = await countAuditEntries({ db }, { filter, after: since, until: now })
  if (!fresh.total) return null
  // Nobody is named: the addresses tried are not in the alert.
  return { count: fresh.total, items: [describe(recent.total, recent.distinct)], actorIds: [] }
}

/**
 * A security alert rule (plan F2c): its `name` (lowercase letters, digits and hyphens; its switch's key too), its
 * `title` (the alert's and the email's) and `help` (what makes it fire, beside its switch) in English and Dutch, and
 * how it fires: `checked`, by its `check` every minute over what happened since the last one, or `raised` from outside
 * (`raiseAlert`) by the part that alone knows (a module's health, the backups).
 */
export type AlertRuleRegistration = { name: string, title: AlertRuleText, help: AlertRuleText } & ({ mode: 'checked', check: AlertCheck } | { mode: 'raised' })

/** The rules, each registered by the part whose records it reads (review foundation 9; plan F2c). */
const RULES = createRegistry<AlertRuleRegistration>('alert rule', 'refuse')
// A module's rule is named `<module>:<name>` (the manifest part `alerts`), so it never meets a core rule's name.
const RULE_NAME = /^(?:[a-z][a-z0-9-]{0,63}:)?[a-z][a-z0-9-]{0,63}$/

/** Registers a rule, from the part whose audit entries or records it reads. A name registered twice is refused. */
export function registerAlertRule(rule: AlertRuleRegistration): void {
  if (!RULE_NAME.test(rule.name)) throw new Error(`Invalid alert rule name "${rule.name}"`)
  RULES.register(rule.name, rule)
}

/** Forgets a module's rule (`<module>:<name>`) before the modules load again; core's rules stay. */
export function unregisterModuleAlertRule(name: string): void {
  if (!name.includes(':')) throw new Error(`"${name}" is a core alert rule, never unregistered`)
  RULES.unregister(name)
}

/** The registered rules' names, in the order their parts registered them (the API loads every part: all of them). */
export function alertRuleNames(): string[] {
  return RULES.names()
}

/** A rule's title in `language`; its name for an alert of a rule no part registers any more. */
const titleOf = (rule: string, language: keyof AlertRuleText): string => RULES.get(rule)?.title[language] ?? rule

// The rules about the error log, usage limits, blocked addresses and outside services; the team's, accounts', modules'
// and the API's protection's register with their parts.

// A usage limit at 80% or 100% (decision 0004 point 15.7): once per limit and level a day, said in plain words.
const LIMIT_WORDS: Record<LimitName, string> = {
  'storage': 'Storage', 'database': 'The database', 'entries': 'Entries', 'team-members': 'Team members', 'accounts': 'Accounts',
  'emails-per-day': 'Emails today', 'queued-jobs': 'Queued jobs', 'api-requests': 'API requests this month'
}
registerAlertRule({
  name: 'limits',
  mode: 'checked',
  title: { en: 'A usage limit is nearly or fully reached', nl: 'Een gebruikslimiet is bijna of helemaal bereikt' },
  help: {
    en: 'One of the limits whoever runs your server set (storage, the database, entries, team members, accounts, emails a day, queued jobs, API requests) reached 80% or 100%. At 100% new ones are refused; nothing is deleted. See Settings, Usage.',
    nl: 'Een van de limieten die de beheerder van je server instelde (opslag, de database, items, teamleden, accounts, e-mails per dag, taken in de wachtrij, API-verzoeken) bereikte 80% of 100%. Bij 100% wordt nieuw geweigerd; er wordt niets verwijderd. Zie Instellingen, Gebruik.'
  },
  check: own(async (db, _since, now) => {
    const reached = await limitsToAlert({ db }, now)
    return reached.length
      ? { count: reached.length, items: reached.map(({ limit, level }) => `${LIMIT_WORDS[limit]}: ${level === 100 ? 'the limit is reached, new ones are refused' : 'at 80% of the limit'}`), actorIds: [] }
      : null
  })
})

// A blocked address the business relies on (decision 0013 point 22.3): named by who relies on it, never by the address.
registerAlertRule({
  name: 'email-suppressed',
  mode: 'checked',
  title: { en: 'Email to your own address is blocked', nl: 'E-mail naar een eigen adres is geblokkeerd' },
  help: {
    en: 'A team member\'s address, or one a form sends its submissions to, was blocked after a bounce or a spam complaint. The submissions are still on the Forms screen.',
    nl: 'Het adres van een teamlid, of een adres waar een formulier zijn inzendingen naartoe stuurt, is geblokkeerd na een bounce of een spamklacht. De inzendingen staan nog op het scherm Formulieren.'
  },
  check: own(async (db, since, now) => {
    const items = await watchedSuppressionsSince({ db }, since, now)
    return items.length ? { count: items.length, items: items.map(label => `Email to ${label} is blocked after a bounce or a complaint`), actorIds: [] } : null
  })
})
/** How long a breaker is open in one stretch before the `outside-service` alert names it (decision 0018 point 13.11). */
export const OUTSIDE_SERVICE_ALERT_MS = 10 * 60_000

// An outside service SHADE stopped calling (decision 0018 point 13.11): once per stretch, when its tenth minute falls in this
// check's window. Named by who calls it and its host, never a path.
registerAlertRule({
  name: 'outside-service',
  mode: 'checked',
  title: { en: 'An outside service keeps failing', nl: 'Een externe dienst blijft falen' },
  help: {
    en: 'SHADE stopped calling an outside service for 10 minutes in a row because it kept failing (a payment provider, email, storage, a webhook address or a plugin\'s service). It tries again every few minutes. See Outside services on the Modules page.',
    nl: 'SHADE belt een externe dienst al 10 minuten niet, omdat die bleef falen (een betaalprovider, e-mail, opslag, een webhookadres of de dienst van een plugin). Het probeert het om de paar minuten opnieuw. Zie Externe diensten op de pagina Modules.'
  },
  check: own(async (_db, since, now) => {
    const due = (await listBreakers()).filter(breaker => breaker.since + OUTSIDE_SERVICE_ALERT_MS > since.getTime() && breaker.since + OUTSIDE_SERVICE_ALERT_MS <= now.getTime())
    if (!due.length) return null
    return {
      count: due.length,
      items: due.map(breaker => line(`${breaker.owner.startsWith('package:') ? `The ${breaker.owner.slice('package:'.length)} plugin` : `SHADE's ${breaker.owner} feature`} has not called ${breaker.host} for ${Math.floor((now.getTime() - breaker.since) / 60_000)} minutes: it kept failing${breaker.lastFailure ? ` (last: ${breaker.lastFailure})` : ''}. SHADE tries it again every few minutes; see Outside services on the Modules page.`)),
      actorIds: []
    }
  })
})

// What a browser wrote (a site's visitors; a module's admin part in an editor's browser, decision 0018) is the
// browser's text, or an attacker's: never quoted, only counted. A server-side error is quoted, scrubbed and cut short.
// Errors only: a warning is listed on the Errors screen and never alerts (decision 0018 point 2).
registerAlertRule({
  name: 'new-error',
  mode: 'checked',
  title: { en: 'A new error', nl: 'Een nieuwe fout' },
  help: {
    en: 'An error that was not in the log before.',
    nl: 'Een fout die nog niet in de log stond.'
  },
  check: own(async (db, since, now) => {
    const filter = and(gt(errorLog.firstSeenAt, since), lte(errorLog.firstSeenAt, now), eq(errorLog.level, 'error'))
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
  })
})

/** A server-side error's message as an alert quotes it: scrubbed, at most QUOTED_MESSAGE characters. */
function quote(message: string): string {
  const clean = scrub(message, Number.MAX_SAFE_INTEGER).replace(/\s+/g, ' ').trim()
  return clean.length > QUOTED_MESSAGE ? `${clean.slice(0, QUOTED_MESSAGE - 1)}…` : clean
}

/** Which rules are on in the stored switches: every registered rule, unless an admin switched it off. */
const rulesOn = ({ rules }: { rules: Record<string, boolean> }): Record<string, boolean> =>
  Object.fromEntries(alertRuleNames().map(rule => [rule, rules[rule] !== false]))

/** Which rules are on (`security_alert_rules`: a rule switched off is `false`; one without a row is on). */
async function switches(db: DbOrTx): Promise<Record<string, boolean>> {
  const rows = await db.select({ rule: securityAlertRules.rule, enabled: securityAlertRules.enabled }).from(securityAlertRules)
  return rulesOn({ rules: Object.fromEntries(rows.map(row => [row.rule, row.enabled])) })
}

/** The alert rules and whether each is on. Permission `errors.read`. */
export async function getAlertRules(ctx: ServiceContext): Promise<AlertRulesView> {
  assertCan(ctx.actor, 'errors.read')
  const on = await switches(db(ctx))
  return {
    rules: RULES.values().map(rule => ({ rule: rule.name, on: on[rule.name] ?? true, title: rule.title, help: rule.help })),
    emailConfigured: await isEmailConfigured(ctx)
  }
}

/**
 * Switches alert rules on or off; a name no part registered is refused (VALIDATION). Permission `errors.manage`
 * (admins only, never a read token). Audit
 * `settings.update` on the target `alerts`, with what changed. A rule switched off is emailed to every active admin
 * (after the change is stored), so one admin cannot silence the alerts without the others knowing.
 */
export async function updateAlertRules(ctx: ServiceContext, input: z.input<typeof UpdateAlertRulesInput>): Promise<AlertRulesView> {
  assertCan(ctx.actor, 'errors.manage')
  const { rules } = parseInput(UpdateAlertRulesInput, input)
  const unknown = Object.keys(rules).filter(rule => !RULES.has(rule))
  if (unknown.length) throw validation(INVALID_INPUT, 'Invalid input', unknown.map(rule => ({ path: `rules.${rule}`, message: 'No such alert rule', key: 'errors.errors.noSuchRule' })))
  const changed = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // Read under the lock: a switch saved at the same moment is kept (the concurrency pass).
    await advisoryLock(tx, 'alert-rules')
    const before = await switches(tx)
    const changes = Object.entries(rules).filter((change): change is [string, boolean] => change[1] !== undefined && before[change[0]] !== change[1])
    if (!changes.length) return changes
    const updatedBy = teamMemberIdOf(ctx)
    for (const [rule, enabled] of changes) {
      await tx.insert(securityAlertRules).values({ rule, enabled, updatedBy })
        .onConflictDoUpdate({ target: securityAlertRules.rule, set: { enabled, updatedBy, updatedAt: new Date() } })
    }
    await recordAudit(inTx, ctx, {
      action: 'settings.update',
      targetType: SETTINGS_TARGET,
      targetId: SETTINGS_TARGET,
      summary: `Changed the security alerts: ${changes.map(([rule, on]) => `${rule} ${on ? 'on' : 'off'}`).join(', ')}`,
      meta: { changed: Object.fromEntries(changes) }
    })
    return changes
  })
  const off = changed.filter(([, on]) => !on).map(([rule]) => rule)
  if (off.length) {
    const by = ctx.actor.name || 'an admin'
    await emailAdmins(ctx, 'switched-off', (words, language) => ({ title: words.switchedOff, items: off.map(rule => line(words.switchedOffBy(titleOf(rule, language), by))) }))
  }
  return getAlertRules(ctx)
}

function toAlert(row: typeof securityAlerts.$inferSelect): SecurityAlert {
  return {
    id: row.id,
    rule: row.rule,
    title: RULES.get(row.rule)?.title ?? { en: row.rule, nl: row.rule },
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
  const rows = await db(ctx).select().from(securityAlerts).orderBy(desc(securityAlerts.lastAt), desc(securityAlerts.id)).limit(50)
  return rows.map(toAlert)
}

const WORDS = {
  en: {
    switchedOff: 'Security alerts were switched off',
    switchedOffBy: (rule: string, by: string) => `${rule}: switched off by ${by}`
  },
  nl: {
    switchedOff: 'Beveiligingsmeldingen zijn uitgezet',
    switchedOffBy: (rule: string, by: string) => `${rule}: uitgezet door ${by}`
  }
}

type Words = (typeof WORDS)['en']

/**
 * Emails every active admin, in their own admin language: a title and lines (`compose`). True when it went out.
 * Never throws.
 */
async function emailAdmins(ctx: ServiceContext, what: string, compose: (words: Words, language: keyof AlertRuleText) => { title: string, items: string[] }): Promise<boolean> {
  try {
    if (!await isEmailConfigured(ctx)) return false
    const admins = await teamPeople().adminEmails(db(ctx))
    if (!admins.length) return false
    const { siteName } = await readSiteSettings(ctx)
    for (const { language, to } of await languageGroups(ctx, admins)) {
      // The title and lines are the admin's texts (English and Dutch, decision 0017); the email's language may be any.
      const admin = fittingLanguage(language, ['en', 'nl']) === 'nl' ? 'nl' : 'en'
      const { title, items } = compose(WORDS[admin], admin)
      // The wording an admin may edit (decision 0013 point 23); the title and the items stay SHADE's.
      const mail = await composeEmail(ctx, 'alerts.security', language, { siteName: siteName || 'SHADE', title, items: items.map(item => `- ${item}`).join('\n') })
      await sendEmail(systemContext(ctx, 'alerts', ctx.via), { to, ...mail }, { source: 'alerts' })
    }
    return true
  } catch (error) {
    log.error(`could not email the ${what} alert`, { error })
    return false
  }
}

/**
 * Raises an alert, or adds to the rule's alert of the last hour, inside the check's transaction. Only a new alert is
 * audited (`errors.alert`) and, once the check committed, emailed. Returns the alert's id and whether it is new.
 */
async function raise(tx: DbOrTx, ctx: ServiceContext, rule: string, finding: AlertFinding, now: Date): Promise<{ id: string, raised: boolean }> {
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
  await recordAudit(withDb(ctx, tx), ctx, {
    action: 'errors.alert',
    targetType: 'alert',
    targetId: row!.id,
    summary: `Security alert: ${titleOf(rule, 'en')}`,
    meta: { rule, count: finding.count }
  })
  return { id: row!.id, raised: true }
}

/** Replaces rules, for tests only (a rule that fails). */
export interface CheckAlertsOptions {
  rules?: Record<string, AlertCheck>
}

/**
 * Runs every `checked` rule that is on over what happened since the last check (the `errors.alerts` job, every minute, as the
 * system). Needs `errors.read`. One transaction: each rule runs in its own savepoint, so a rule that fails is reported
 * and rolled back alone while the others and the mark of what was checked still commit; the failed rule keeps where it
 * started (`behind`), so the next check looks at that window again rather than past it. Emails go out only after
 * that commit, so an alert is never emailed twice because a later step failed. Returns the rules that raised a new
 * alert.
 */
export async function checkAlerts(ctx: ServiceContext, now = new Date(), options: CheckAlertsOptions = {}): Promise<string[]> {
  assertCan(ctx.actor, 'errors.read')
  const checks: Record<string, AlertCheck> = Object.fromEntries(RULES.values().flatMap(rule => rule.mode === 'checked' ? [[rule.name, rule.check]] : []))
  const rules: Record<string, AlertCheck> = { ...checks, ...options.rules }
  const raised = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [checked] = await tx.select().from(securityAlertChecks)
    const behind = checked?.behind ?? {}
    const checkedSince = checked?.checkedAt ?? new Date(now.getTime() - ALERTS_INTERVAL_MS)
    // A rule that failed before looks again from where it stopped; one that fails now keeps that place.
    const stillBehind: Record<string, string> = {}
    const on = await switches(tx)
    const found: { rule: string, finding: AlertFinding, id: string }[] = []
    for (const rule of alertRuleNames()) {
      // A raised rule has no check: it is raised from outside (`raiseAlert`).
      const check = rules[rule]
      if (!on[rule] || !check) continue
      const since = behind[rule] ? new Date(behind[rule]) : checkedSince
      try {
        const alert = await tx.transaction(async (savepoint) => {
          const finding = await check(savepoint, since, now)
          return finding?.count ? { finding, ...await raise(savepoint, ctx, rule, finding, now) } : null
        })
        if (alert?.raised) found.push({ rule, finding: alert.finding, id: alert.id })
      } catch (error) {
        log.error(`the ${rule} rule failed`, { error })
        stillBehind[rule] = since.toISOString()
      }
    }
    await tx.insert(securityAlertChecks).values({ id: true, checkedAt: now, behind: stillBehind })
      .onConflictDoUpdate({ target: securityAlertChecks.id, set: { checkedAt: now, behind: stillBehind } })
    return found
  })
  for (const { rule, finding, id } of raised) {
    if (!await emailAdmins(ctx, rule, (_words, language) => ({ title: titleOf(rule, language), items: finding.items }))) continue
    await db(ctx).update(securityAlerts).set({ emailedAt: new Date() }).where(eq(securityAlerts.id, id))
      .catch((error: unknown) => log.error(`could not mark the ${rule} alert as emailed`, { error }))
  }
  return raised.map(alert => alert.rule)
}

/**
 * Raises an alert for a `raised` rule, from outside the rules' checks, when it is on: the modules' health checks raise
 * `module-health` (decision 0013 point 19), since only they know how long a module has been unhealthy. Throttled,
 * audited and emailed as a rule's alert is. Returns whether a new alert was raised. Needs `errors.read`. A rule that
 * is not registered as `raised` is a bug in the caller: it throws.
 */
export async function raiseAlert(ctx: ServiceContext, rule: string, finding: AlertFinding, now = new Date()): Promise<boolean> {
  assertCan(ctx.actor, 'errors.read')
  if (RULES.get(rule)?.mode !== 'raised') throw new Error(`The alert rule ${rule} is not registered as raised`)
  if (!finding.count) return false
  const alert = await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    if (!(await switches(tx))[rule]) return null
    return raise(tx, ctx, rule, { ...finding, items: finding.items.map(line) }, now)
  })
  if (!alert?.raised) return false
  if (await emailAdmins(ctx, rule, (_words, language) => ({ title: titleOf(rule, language), items: finding.items.map(line) }))) {
    await db(ctx).update(securityAlerts).set({ emailedAt: new Date() }).where(eq(securityAlerts.id, alert.id))
      .catch((error: unknown) => log.error(`could not mark the ${rule} alert as emailed`, { error }))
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
registerCoreSchedule(environment => alertsSchedule(db(environment)))
