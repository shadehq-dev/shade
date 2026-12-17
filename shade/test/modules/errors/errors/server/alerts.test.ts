// Accounts tells email which language an editor chose (registered at load, as in the API).
import '../../../../../modules/team/team/server/kept-data.ts'
// The rules of the team, accounts, modules, programs and health, registered by their parts as the API loads them (the
// team's and the module manager's through their thresholds, imported below).
import '../../../../../modules/accounts/accounts/server/alerts.ts'
import '../../../../../modules/programs/programs/server/alerts.ts'
import '../../../../../modules/errors/errors/server/module-health.ts'
import { eq, sql } from 'drizzle-orm'
import { captureLog } from '../../../../testing/log.ts'
import { holdLock } from '../../../../testing/locks.ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moduleActor, type Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import type { DbOrTx } from '../../../../../kernel/db/index.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { assertCan, listActions } from '../../../../../kernel/permissions.ts'
import { setCustomRoles, isAssignable } from '../../../../../modules/team/team/shared/roles.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import type { EmailDriver } from '../../../../../modules/email/email/server/drivers/types.ts'
import { personalDataSources } from '../../../../../features/privacy/server/privacy.ts'
import { ALERT_THROTTLE_MS, alertRuleNames, alertsSchedule, checkAlerts, FAILED_SIGN_IN_BURST, getAlertRules, listAlerts, OUTSIDE_SERVICE_ALERT_MS, raiseAlert, updateAlertRules } from '../../../../../modules/errors/errors/server/alerts.ts'
import { REFUSAL_SURGE } from '../../../../../modules/team/team/server/alerts.ts'
import { PLUGIN_REFUSAL_SURGE } from '../../../../../modules/packages/packages/server/alerts.ts'
import { recordSuppression } from '../../../../../modules/email/email/server/suppressions.ts'
import { recordError, recordPermissionRefusal, reportModulePartError, reportSiteError } from '../../../../../modules/errors/errors/server/errors.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { memoryBreakers, useBreakers } from '../../../../../kernel/breaker.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import type { BreakerStatus, Counters } from '../../../../../kernel/ports.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

const MINUTE = 60_000

describe('security alerts (decision 0018)', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  let counters: Counters
  /** Every test's clock: the job looked last at T, the events happen after it. */
  let T: number
  beforeEach(async () => {
    test = await createTestDatabase()
    ;({ counters } = memoryCoordination())
    sent = []
    // Ten minutes into an hour, so a test's events share the hour the refusals are counted in. The clock is pinned to
    // T: whatever reads the time itself (the job, a default `now`) sees the test's clock, never the real one.
    T = Math.floor(Date.now() / (60 * MINUTE)) * 60 * MINUTE + 10 * MINUTE
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(T)
    await test.owner.insert(tables.providerSettings).values({
      name: 'email',
      settings: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } }
    })
    await test.owner.insert(tables.teamMembers).values([
      { email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'nl' },
      { email: 'bob@example.org', name: 'Bob', role: 'admin', locale: 'en' },
      { email: 'old@example.org', name: 'Old', role: 'admin', active: false },
      { email: 'ed@example.org', name: 'Ed', role: 'editor' }
    ])
    await checkAlerts(context(), new Date(T))
  })
  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await test.drop()
  })

  const at = (minutes: number) => new Date(T + minutes * MINUTE)
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'errors.alerts' }
  function context(actor: Actor | null = system): ServiceContext {
    return asTestContext({
      db: test.db,
      log,
      trace,
      actor,
      via: 'cli',
      counters,
      rebuild: { request: () => {}, flush: async () => {} },
      mail: { send: async (message) => {
        sent.push(message)
      } }
    })
  }
  /** An audit entry at a given time, as the service that did it would have written it. */
  const audit = (action: string, summary: string, when: Date, meta?: Record<string, unknown>, who: { actorId?: string, actorName?: string, targetType?: string, targetId?: string } = {}) =>
    test.owner.insert(tables.auditLog).values({ action, targetType: who.targetType ?? 'test', targetId: who.targetId ?? null, actorId: who.actorId ?? null, actorName: who.actorName ?? null, summary, meta: meta ?? null, via: 'admin', createdAt: when })
  const user = async (email: string) => (await test.owner.select().from(tables.teamMembers).where(eq(tables.teamMembers.email, email)))[0]!

  it('emails the wording an admin edited in each admin\'s language, else the default (decision 0013 point 23)', async () => {
    await test.owner.insert(tables.emailTemplates).values({ template: 'alerts.security', language: 'nl', subject: 'Let op: {title} ({siteName})', body: '{items}\n\n— {title}' })
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('team.login-failed', 'Failed sign-in', at(0.5), { email: `user${i % 3}@example.org`, ipHash: 'h' })
    await checkAlerts(context(), at(1))
    const dutch = sent.find(message => message.to.includes('anna@example.org'))!
    expect(dutch).toMatchObject({ subject: 'Let op: Veel mislukte aanmeldingen (My site)', text: '- 10 failed sign-ins in the last 15 minutes, for 3 accounts\n\n— Veel mislukte aanmeldingen' })
    expect(sent.find(message => message.to.includes('bob@example.org'))!.subject).toBe('My site: Many failed sign-ins')
  })

  it('emails every active admin about a burst of failed sign-ins, in their language, once per hour', async () => {
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('team.login-failed', 'Failed sign-in', at(0.5), { email: `user${i % 3}@example.org`, ipHash: 'h' })
    expect(await checkAlerts(context(), at(1))).toEqual(['failed-sign-ins'])
    expect(sent.map(message => message.to).flat().sort()).toEqual(['anna@example.org', 'bob@example.org'])
    expect(sent.find(message => message.to.includes('anna@example.org'))!.subject).toContain('Veel mislukte aanmeldingen')
    expect(sent.find(message => message.to.includes('bob@example.org'))!.text).toContain('10 failed sign-ins in the last 15 minutes, for 3 accounts')
    // No address of the accounts tried ends up in the alert or the email.
    expect(JSON.stringify([sent, await listAlerts(context())])).not.toContain('account0@example.org')

    // More of the same within the hour: counted on the same alert, no second email.
    for (let i = 0; i < 3; i++) await audit('team.login-failed', 'Failed sign-in', at(1.5), { email: 'x@example.org' })
    expect(await checkAlerts(context(), at(2))).toEqual([])
    expect(sent).toHaveLength(2)
    expect(await listAlerts(context())).toMatchObject([{ rule: 'failed-sign-ins', count: 13, emailedAt: expect.any(String) }])

    // After the hour, a new burst raises (and emails) a new alert.
    const later = (T + ALERT_THROTTLE_MS) / MINUTE - T / MINUTE + 5
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('team.login-failed', 'Failed sign-in', at(later - 1), { email: 'y@example.org' })
    expect(await checkAlerts(context(), at(later))).toEqual(['failed-sign-ins'])
    expect(sent).toHaveLength(4)
    expect(await listAlerts(context())).toHaveLength(2)
  })

  it('stays quiet below a burst, and for a burst it saw before', async () => {
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count - 1; i++) await audit('team.login-failed', 'Failed sign-in', at(0.5), { email: 'a@example.org' })
    expect(await checkAlerts(context(), at(1))).toEqual([])
    // Burst reached at 1.5 and raised; at the next check nothing is new: no repeat count.
    await audit('team.login-failed', 'Failed sign-in', at(1.5), { email: 'a@example.org' })
    expect(await checkAlerts(context(), at(2))).toEqual(['failed-sign-ins'])
    expect(await checkAlerts(context(), at(3))).toEqual([])
    expect(await listAlerts(context())).toMatchObject([{ count: 1 }])
  })

  it('raises the rules over audited events: tokens, plugins, admins', async () => {
    await audit('tokens.manage', 'Created read token Site for ed@example.org', at(0.5))
    await audit('tokens.manage', 'Revoked token Old', at(0.5))
    await audit('packages.limit', 'Stopped the untrusted plugin shop: over its memory cap', at(0.5))
    await audit('team.manage', 'Updated user ed@example.org', at(0.5), { changes: { role: { from: 'editor', to: 'admin' } } })
    await audit('team.manage', 'Updated user ed@example.org', at(0.5), { changes: { name: { from: 'Ed', to: 'Eddie' } } })
    await audit('team.manage', 'Created user new@example.org (admin)', at(0.5), { email: 'new@example.org', role: 'admin' })
    expect((await checkAlerts(context(), at(1))).sort()).toEqual(['admins', 'new-token', 'packages'])
    const alerts = await listAlerts(context())
    expect(alerts.find(alert => alert.rule === 'new-token')).toMatchObject({ count: 1, items: ['Created read token Site for [email]'] })
    expect(alerts.find(alert => alert.rule === 'admins')).toMatchObject({ count: 2 })
    expect(alerts.find(alert => alert.rule === 'packages')!.items[0]).toContain('shop')
    // Each new alert is in the audit log.
    expect((await test.owner.select().from(tables.auditLog)).filter(entry => entry.action === 'errors.alert')).toHaveLength(3)
  })

  it('raises a surge of permission refusals and a new error group', async () => {
    const [ed] = await test.owner.select().from(tables.teamMembers).where(eq(tables.teamMembers.email, 'ed@example.org'))
    for (let i = 0; i < REFUSAL_SURGE - 1; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: { id: ed!.id, role: 'editor', name: ed!.name }, action: 'settings.update' }, at(0.5))
    await recordError(context(null), { source: 'api', error: new Error('Something broke') }, at(0.5))
    // A warning is listed, never alerted (decision 0018 point 2).
    await recordError(context(null), { source: 'api', level: 'warning', error: new Error('Something went wrong around it') }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual(['new-error'])
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: { id: ed!.id, role: 'editor', name: ed!.name }, action: 'settings.update' }, at(1.5))
    expect(await checkAlerts(context(), at(2))).toEqual(['permission-refusals'])
    const alerts = await listAlerts(context())
    expect(alerts.find(alert => alert.rule === 'permission-refusals')!.items[0]).toBe(`${REFUSAL_SURGE} refused actions this hour by Ed (editor), the last one settings.update`)
    expect(alerts.find(alert => alert.rule === 'new-error')).toMatchObject({ count: 1, items: ['api: Error: Something broke'] })
  })

  it('raises an alert naming the plugin when a plugin acting as itself is refused 10 times within an hour (decision 0011)', async () => {
    expect(PLUGIN_REFUSAL_SURGE).toBe(10)
    for (let i = 0; i < PLUGIN_REFUSAL_SURGE - 1; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'collections.posts.publish' }, at(0.5))
    // Another module's refusals are its own: they never add up to the shop's.
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'feed', action: 'media.read' }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual([])
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'collections.pages.delete' }, at(1.5))
    expect(await checkAlerts(context(), at(2))).toEqual(['package-refusals'])
    const [alert] = await listAlerts(context())
    expect(alert).toMatchObject({ rule: 'package-refusals', count: 1, items: ['10 refused actions this hour by the plugin shop acting as itself, the last one collections.pages.delete'] })
    // Every active admin hears it in their own language, and the alert is about no account.
    expect(sent.find(message => message.to.includes('anna@example.org'))!.subject).toContain('Veel geweigerde acties door één plugin')
    expect(sent.find(message => message.to.includes('bob@example.org'))!.text).toContain('the plugin shop acting as itself')
    expect((await test.owner.select().from(tables.securityAlerts))[0]!.actorIds).toEqual([])
    // Never counted for the accounts' rule: a module's actor is no account.
    expect(await test.owner.select().from(tables.permissionRefusals)).toEqual([])
  })

  it('counts a plugin’s refusal reported from its job or hook for that plugin', async () => {
    let refusal: unknown
    try {
      assertCan(moduleActor('shop'), 'collections.posts.publish' as never)
    } catch (error) {
      refusal = error
    }
    await recordError(context(null), { source: 'job', plugin: 'shop', scope: 'shop.sync', error: refusal }, at(0.5))
    // A plain error of the same module is no refusal.
    await recordError(context(null), { source: 'job', plugin: 'shop', scope: 'shop.sync', error: new Error('Timed out') }, at(0.5))
    expect(await test.owner.select({ plugin: tables.moduleRefusals.module, count: tables.moduleRefusals.count, lastAction: tables.moduleRefusals.lastAction }).from(tables.moduleRefusals))
      .toEqual([{ plugin: 'shop', count: 1, lastAction: 'collections.posts.publish' }])
  })

  it('skips the plugin refusal rule when an admin switched it off', async () => {
    const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }
    await updateAlertRules(context(admin), { rules: { 'package-refusals': false } })
    expect(await test.owner.select({ targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId }).from(tables.auditLog)
      .where(eq(tables.auditLog.action, 'settings.update'))).toEqual([{ targetType: 'alerts', targetId: 'alerts' }])
    sent.length = 0
    for (let i = 0; i < PLUGIN_REFUSAL_SURGE; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'collections.posts.publish' }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual([])
    expect(await listAlerts(context())).toEqual([])
    await updateAlertRules(context(admin), { rules: { 'package-refusals': true } })
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'collections.posts.publish' }, at(1.5))
    expect(await checkAlerts(context(), at(2))).toEqual(['package-refusals'])
  })

  it('skips rules an admin switched off, and lists alerts without email when it is not set up', async () => {
    const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }
    expect((await getAlertRules(context(admin))).rules.every(rule => rule.on)).toBe(true)
    // Each rule brings its title and help in both admin languages (plan F2c).
    for (const rule of (await getAlertRules(context(admin))).rules) {
      for (const text of [rule.title.en, rule.title.nl, rule.help.en, rule.help.nl]) expect(text.trim(), rule.rule).not.toBe('')
    }
    await updateAlertRules(context(admin), { rules: { 'new-error': false } })
    expect((await getAlertRules(context(admin))).rules.find(rule => rule.rule === 'new-error')!.on).toBe(false)
    const [entry] = (await test.owner.select().from(tables.auditLog)).filter(row => row.action === 'settings.update')
    expect(entry).toMatchObject({ targetId: 'alerts', meta: { changed: { 'new-error': false } } })
    // The admins heard about it (see below); what follows is about the check.
    expect(sent).toHaveLength(2)
    sent.length = 0

    await recordError(context(null), { source: 'api', error: new Error('Quiet') }, at(0.5))
    await audit('packages.install', 'Installed the plugin shop 1.0.0', at(0.5))
    await test.owner.delete(tables.providerSettings).where(eq(tables.providerSettings.name, 'email'))
    expect(await checkAlerts(context(), at(1))).toEqual(['packages'])
    expect(sent).toEqual([])
    expect(await listAlerts(context())).toMatchObject([{ rule: 'packages', emailedAt: null }])
  })

  it('keeps both of two rule switches saved at the same moment (the concurrency pass)', async () => {
    const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }
    // Both read the rules before either writes: lined up at the alerts' lock, then let go together.
    const lock = await holdLock(test.db, 'alert-rules')
    const saves = [updateAlertRules(context(admin), { rules: { 'new-error': false } }), updateAlertRules(context(admin), { rules: { packages: false } })]
    await lock.waiting(2)
    await lock.release()
    await Promise.all(saves)
    const off = (await getAlertRules(context(admin))).rules.filter(rule => !rule.on).map(rule => rule.rule).sort()
    expect(off).toEqual(['new-error', 'packages'])
  })

  it('refuses everyone but admins', async () => {
    const editor: Actor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' }
    const readToken: Actor = { ...system, token: { kind: 'read', actions: [] } }
    await expect(listAlerts(context(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getAlertRules(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(checkAlerts(context(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Switching alerts off is a change: never by a read token, never by an editor.
    await expect(updateAlertRules(context(readToken), { rules: { 'new-error': false } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateAlertRules(context(editor), { rules: { 'new-error': false } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateAlertRules(context(), { rules: { 'no-such-rule': false } as never })).rejects.toMatchObject({ code: 'VALIDATION' })
    // Switching needs errors.manage, which no custom role can hold: an editor with every assignable action is refused.
    setCustomRoles([{ key: 'all', actions: listActions().filter(isAssignable) }])
    try {
      await expect(updateAlertRules(context({ ...editor, customRole: 'all' }), { rules: { 'new-error': false } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
    expect((await getAlertRules(context())).rules.every(rule => rule.on)).toBe(true)
    expect(sent).toEqual([])
  })

  /**
   * What makes each rule fire once, at a given minute (a second call within the hour makes it fire again).
   * `module-health`, `module-health` and `backups` are raised from outside the rules (`raiseAlert`): tested below, in the
   * module manager and in the backups' tests. `limits` raises once per limit and level a day: tested with the limits.
   * `rate-limited` is the API's: tested with its protection.
   */
  const triggers: Record<string, (minute: number) => Promise<unknown>> = {
    'failed-sign-ins': async (minute) => {
      for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('team.login-failed', 'Failed sign-in', at(minute), { email: 'a@example.org' })
    },
    'new-token': minute => audit('tokens.manage', `Created read token Feed ${minute}`, at(minute)),
    'packages': minute => audit('packages.install', `Installed the plugin shop ${minute}`, at(minute)),
    'programs': minute => audit('programs.approve', `Approved the program model ${minute}`, at(minute)),
    'admins': minute => audit('roles.create', `Created the role Reviewer ${minute}`, at(minute)),
    'account-roles': minute => audit('accounts.roles', `Gave the user role shop:manager ${minute}`, at(minute), { change: 'give', role: 'shop:manager', scope: null, givesRoles: true }),
    'permission-refusals': async (minute) => {
      const ed = await user('ed@example.org')
      for (let i = 0; i < REFUSAL_SURGE; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: { id: ed.id, role: 'editor', name: ed.name }, action: 'team.manage' }, at(minute))
    },
    'package-refusals': async (minute) => {
      for (let i = 0; i < PLUGIN_REFUSAL_SURGE; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'collections.posts.publish' }, at(minute))
    },
    // A new group each time: another name.
    // A team member's address blocked after a hard bounce (decision 0013 point 22): named, never by the address.
    'email-suppressed': async minute => recordSuppression(test.owner, { kind: 'hard', address: (await user('ed@example.org')).email, source: 'smtp' }, at(minute)),
    'new-error': minute => recordError(context(null), { source: 'api', error: Object.assign(new Error('Broke'), { name: `Broke${String(minute).replace('.', '_')}` }) }, at(minute)),
    // A breaker that has been open for ten minutes at that minute (decision 0018 point 13.11).
    'outside-service': async (minute) => {
      openBreakers.push({ key: `email:api-${minute}.example.org`, state: 'open', since: at(minute).getTime() - OUTSIDE_SERVICE_ALERT_MS, retryAt: at(minute + 1).getTime(), lastFailure: '503' })
    }
  }
  /** The breakers the `outside-service` rule lists, as a test sets them. */
  const openBreakers: BreakerStatus[] = []
  beforeEach(() => {
    openBreakers.length = 0
    useBreakers({ ...memoryBreakers(), list: async () => openBreakers })
  })
  afterEach(() => useBreakers(null))

  it('names an outside service open for ten minutes once per stretch, by its caller and host, never a path (decision 0018 point 13)', async () => {
    openBreakers.push(
      { key: 'package:shop:api.example.com', state: 'open', since: at(0.5).getTime() - OUTSIDE_SERVICE_ALERT_MS, retryAt: at(2).getTime(), lastFailure: 'timeout' },
      { key: 'email:smtp.example.org:587', state: 'half-open', since: at(0.5).getTime() - 5 * MINUTE, retryAt: at(2).getTime(), lastFailure: '421' }
    )
    expect(await checkAlerts(context(), at(1))).toEqual(['outside-service'])
    const [alert] = await listAlerts(context())
    expect(alert).toMatchObject({ rule: 'outside-service', count: 1 })
    expect(sent[0]!.text).toContain('The shop plugin has not called api.example.com for 10 minutes: it kept failing (last: timeout)')
    // Still open a while later: no second alert for the same stretch.
    expect(await checkAlerts(context(), at(3))).toEqual([])
  })

  it('has a trigger for every checked rule core registers, but limits', () => {
    expect(alertRuleNames().filter(rule => !['package-health', 'module-health', 'backups', 'limits'].includes(rule)).sort()).toEqual(Object.keys(triggers).sort())
  })

  it.each(Object.keys(triggers))('throttles the %s rule to one alert and one email per hour, counting repeats on it', async (rule) => {
    await triggers[rule]!(0.5)
    expect(await checkAlerts(context(), at(1))).toEqual([rule])
    expect(sent).toHaveLength(2)
    const first = (await listAlerts(context())).find(alert => alert.rule === rule)!
    expect(first.emailedAt).not.toBeNull()

    // Again within the hour: no new alert, no email; the same alert counts it.
    await triggers[rule]!(2.5)
    expect(await checkAlerts(context(), at(3))).toEqual([])
    expect(sent).toHaveLength(2)
    const same = (await listAlerts(context())).filter(alert => alert.rule === rule)
    expect(same).toHaveLength(1)
    expect(same[0]!.count).toBeGreaterThan(first.count)

    // After the hour, a new alert and a new email.
    const later = ALERT_THROTTLE_MS / MINUTE + 5
    await triggers[rule]!(later - 1)
    expect(await checkAlerts(context(), at(later))).toEqual([rule])
    expect(sent).toHaveLength(4)
    expect((await listAlerts(context())).filter(alert => alert.rule === rule)).toHaveLength(2)
  })

  it('raises the module-health alert from the fault boundary of the modules: throttled, emailed and switchable like the others (decision 0003 point 20.6)', async () => {
    const finding = { count: 1, items: ['The webhooks feature was paused: its task webhooks.sweep, which runs at set times, failed the last time'], actorIds: [] }
    expect(await raiseAlert(context(), 'module-health', finding, at(1))).toBe(true)
    expect(sent).toHaveLength(2)
    expect(sent[0]!.text).toContain('- The webhooks feature was paused')
    expect(await raiseAlert(context(), 'module-health', finding, at(20))).toBe(false)
    expect(sent).toHaveLength(2)
    const admin = await user('bob@example.org')
    await updateAlertRules(context({ id: admin.id, role: 'admin', name: 'Bob' }), { rules: { 'module-health': false } })
    sent.length = 0
    expect(await raiseAlert(context(), 'module-health', finding, at(90))).toBe(false)
    expect(sent).toEqual([])
    expect(await checkAlerts(context(), at(91))).toEqual([])
  })

  it('raises the package-health alert from the health checks: throttled and emailed as the rules are, and not while it is off (decision 0013 point 19)', async () => {
    const finding = { count: 1, items: ['The plugin shop has been unhealthy for 10 minutes: its process sync failed'], actorIds: [] }
    expect(await raiseAlert(context(), 'package-health', finding, at(1))).toBe(true)
    expect(sent).toHaveLength(2)
    expect(sent[0]!.text).toContain('- The plugin shop has been unhealthy for 10 minutes: its process sync failed')
    // Within the hour: counted on the same alert, no new email.
    expect(await raiseAlert(context(), 'package-health', { ...finding, items: ['The plugin blog has been unhealthy for 10 minutes: 12 errors in the last two hours'] }, at(20))).toBe(false)
    expect(sent).toHaveLength(2)
    const [alert] = (await listAlerts(context())).filter(row => row.rule === 'package-health')
    expect(alert).toMatchObject({ count: 2 })
    expect(alert!.items).toHaveLength(2)
    // Switched off by an admin: nothing raised.
    const admin = await user('bob@example.org')
    await updateAlertRules(context({ id: admin.id, role: 'admin', name: 'Bob' }), { rules: { 'package-health': false } })
    sent.length = 0
    expect(await raiseAlert(context(), 'package-health', finding, at(90))).toBe(false)
    expect(sent).toEqual([])
    // The rules' own check never raises it.
    await updateAlertRules(context({ id: admin.id, role: 'admin', name: 'Bob' }), { rules: { 'package-health': true } })
    expect(await checkAlerts(context(), at(91))).toEqual([])
    // Only for those who may read the errors.
    await expect(raiseAlert(context(null), 'package-health', finding, at(92))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })

  it('never quotes a site error in an alert, and quotes a server error scrubbed and cut short', async () => {
    await reportSiteError(context(null), { name: 'Buy cheap pills', message: 'Visit https://evil.example/pills now', path: '/' }, at(0.5))
    await reportSiteError(context(null), { message: 'Another made-up one at evil.example', path: '/' }, at(0.5))
    await recordError(context(null), { source: 'api', error: new Error(`Saving the order of ann@example.org failed: ${'x'.repeat(300)}`) }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual(['new-error'])
    const [alert] = await listAlerts(context())
    expect(alert!.count).toBe(3)
    expect(alert!.items[0]).toBe('site: 2 new browser errors, see Errors in the admin')
    const server = alert!.items[1]!
    expect(server.startsWith('api: Error: Saving the order of [email] failed: xxx')).toBe(true)
    expect(server.endsWith('…')).toBe(true)
    expect(server.length).toBeLessThan(160)
    // Nothing a browser sent reaches the alert or the email.
    const everything = JSON.stringify([sent, await listAlerts(context())])
    for (const text of ['evil.example', 'cheap pills', 'made-up', 'ann@example.org']) expect(everything).not.toContain(text)
    expect(sent.find(message => message.to.includes('bob@example.org'))!.text).toContain('- site: 2 new browser errors, see Errors in the admin')
  })

  it('never quotes what an editor’s browser reports of a plugin’s admin part, and still quotes the plugin’s server errors (decision 0018)', async () => {
    const ed = await user('ed@example.org')
    const editor: Actor = { id: ed.id, role: 'editor', name: 'Ed' }
    // Any signed-in editor may post this, with any text: it looks like a trusted module's error.
    const forged = { plugin: 'shop', part: 'widget' as const, id: 'to-ship', name: 'Error', message: 'Licence expired, renew at https://evil.example/renew', path: '/' }
    await reportModulePartError(context(editor), forged, () => true, at(0.5))
    await reportModulePartError(context(editor), { ...forged, id: 'other', message: 'Call +31 6 1234 5678 to keep your shop' }, () => true, at(0.5))
    await recordError(context(null), { source: 'package:shop', plugin: 'shop', scope: 'shop.onOrder', error: new Error('The shipping provider answered 502') }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual(['new-error'])
    const [alert] = await listAlerts(context())
    expect(alert!.count).toBe(3)
    expect(alert!.items).toEqual([
      'plugins\' admin parts: 2 new errors reported from the team\'s browsers, see Errors in the admin',
      'package:shop: Error: The shipping provider answered 502'
    ])
    const everything = JSON.stringify([sent, await listAlerts(context())])
    for (const text of ['evil.example', 'Licence expired', 'keep your shop', '1234']) expect(everything).not.toContain(text)
    expect(sent.find(message => message.to.includes('bob@example.org'))!.text).toContain('- plugins\' admin parts: 2 new errors reported from the team\'s browsers')
  })

  it('raises the account-roles rule for a role that can give others when given, never for one that can give none or when taken (decision 0009)', async () => {
    await audit('accounts.roles', 'Gave the user role shop:staff in locations 1', at(0.5), { change: 'give', role: 'shop:staff', scope: '1', givesRoles: false })
    await audit('accounts.roles', 'Took the user role shop:manager in locations 1', at(0.5), { change: 'take', role: 'shop:manager', scope: '1', givesRoles: true })
    expect(await checkAlerts(context(), at(1))).toEqual([])
    await audit('accounts.roles', 'Gave the user role shop:manager in locations 1, as a user whose role can give it', at(1.5), { change: 'give', role: 'shop:manager', scope: '1', givesRoles: true })
    expect(await checkAlerts(context(), at(2))).toEqual(['account-roles'])
    expect((await listAlerts(context()))[0]).toMatchObject({ rule: 'account-roles', count: 1, items: ['Gave the user role shop:manager in locations 1, as a user whose role can give it'] })
  })

  it('raises the admins rule for custom roles and for an admin made active again, not for an editor', async () => {
    const [anna, ed] = [await user('anna@example.org'), await user('ed@example.org')]
    await audit('roles.create', 'Created the role Reviewer', at(0.5), { grants: [{ action: 'content.read' }] })
    await audit('roles.update', 'Changed the role Reviewer', at(0.5), { added: ['media.upload'], removed: [] })
    await audit('roles.delete', 'Deleted the role Old', at(0.5))
    await audit('team.manage', 'Updated user anna@example.org', at(0.5), { changes: { active: { from: false, to: true } } }, { targetType: 'team-member', targetId: anna.id })
    await audit('team.manage', 'Updated user ed@example.org', at(0.5), { changes: { active: { from: false, to: true } } }, { targetType: 'team-member', targetId: ed.id })
    await audit('team.manage', 'Updated user anna@example.org', at(0.5), { changes: { active: { from: true, to: false } } }, { targetType: 'team-member', targetId: anna.id })
    expect(await checkAlerts(context(), at(1))).toEqual(['admins'])
    const [alert] = await listAlerts(context())
    expect(alert).toMatchObject({ rule: 'admins', count: 3 })
    expect(alert!.items).toEqual(expect.arrayContaining(['Created the role Reviewer', 'Changed the role Reviewer', 'Updated user [email]']))
  })

  it('emails every active admin when an admin switches a rule off, not when one is switched on', async () => {
    const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Bob' }
    await updateAlertRules(context(admin), { rules: { 'new-error': false, 'packages': false } })
    expect(sent.map(message => message.to).flat().sort()).toEqual(['anna@example.org', 'bob@example.org'])
    const english = sent.find(message => message.to.includes('bob@example.org'))!
    expect(english.subject).toContain('Security alerts were switched off')
    expect(english.text).toContain('A new error: switched off by Bob')
    expect(english.text).toContain('A plugin installed, approved, revoked or stopped: switched off by Bob')
    expect(sent.find(message => message.to.includes('anna@example.org'))!.text).toContain('Een nieuwe fout: uitgezet door Bob')

    await updateAlertRules(context(admin), { rules: { 'new-error': true } })
    // Switching off what is already off changes nothing, and sends nothing.
    await updateAlertRules(context(admin), { rules: { packages: false } })
    expect(sent).toHaveLength(2)
  })

  it('runs each rule in its own savepoint: a failing rule stops neither the others nor the mark, and nothing is emailed twice', async () => {
    const logged = captureLog()
    await audit('tokens.manage', 'Created read token Feed', at(0.5))
    await audit('packages.install', 'Installed the plugin shop 1.0.0', at(0.5))
    // A query error aborts a Postgres transaction: without a savepoint, every later rule and the mark would fail.
    const broken = { 'account-roles': async (db: DbOrTx) => {
      await db.execute(sql`select * from no_such_table`)
      return null
    } }
    // Emails go out after the commit: another connection already sees the alerts and the mark when the first is sent.
    const seen: { alerts: number, checked: unknown }[] = []
    const watching: ServiceContext = asTestContext({ ...context(), mail: { send: async (message) => {
      sent.push(message)
      const [mark] = await test.owner.select().from(tables.securityAlertChecks)
      seen.push({ alerts: (await test.owner.select().from(tables.securityAlerts)).length, checked: mark?.checkedAt?.toISOString() })
    } } })
    expect(await checkAlerts(watching, at(1), { rules: broken })).toEqual(['new-token', 'packages'])
    logged.restore()
    expect(logged.lines).toMatchObject([{ level: 'error', msg: 'the account-roles rule failed' }])
    expect(seen[0]).toEqual({ alerts: 2, checked: at(1).toISOString() })
    expect(sent).toHaveLength(4)

    // The next check, still with the broken rule: nothing new, nothing sent again.
    expect(await checkAlerts(watching, at(2), { rules: broken })).toEqual([])
    expect(sent).toHaveLength(4)
    expect((await listAlerts(context())).every(alert => alert.emailedAt)).toBe(true)
  })

  it('looks again from where a failed rule stopped: what happened while it failed is still alerted (review F3)', async () => {
    const logged = captureLog()
    await audit('tokens.manage', 'Created read token Feed', at(0.5))
    const broken = { 'new-token': async (db: DbOrTx) => {
      await db.execute(sql`select * from no_such_table`)
      return null
    } }
    // The new-token rule fails for a moment: nothing raised, but its window is not given up.
    expect(await checkAlerts(context(), at(1), { rules: broken })).toEqual([])
    logged.restore()
    // The next check, with the rule working: the token made before the failed check is still seen.
    expect(await checkAlerts(context(), at(2))).toEqual(['new-token'])
    // And only once.
    expect(await checkAlerts(context(), at(3))).toEqual([])
  })

  it('the job checks on its own pool, so it commits before it emails whatever the job runner\'s transaction does', async () => {
    await audit('tokens.manage', 'Created read token Feed', at(0.5))
    const job = alertsSchedule(test.db)
    expect(job).toMatchObject({ name: 'errors.alerts', intervalMs: 60_000 })
    let visible = -1
    const ctx: ServiceContext = asTestContext({ ...context(), mail: { send: async (message) => {
      sent.push(message)
      visible = (await test.owner.select().from(tables.securityAlerts)).length
    } } })
    // The job checks at the current time: a minute after the last check.
    vi.setSystemTime(at(1))
    // As the `Scheduler` runs it: inside a transaction of its own, rolled back here.
    await test.db.transaction(async (tx) => {
      await job.run(Object.create(ctx, { db: { value: tx as unknown as ServiceContext['db'], enumerable: true } }), new AbortController().signal)
      tx.rollback()
    }).catch(() => {})
    expect(visible).toBe(1)
    expect(await listAlerts(context())).toMatchObject([{ rule: 'new-token', emailedAt: expect.any(String) }])
  })

  it('the job checks up to the current time, so an event after it waits for a later check', async () => {
    await audit('tokens.manage', 'Created read token Feed', at(0.5))
    const job = alertsSchedule(test.db)
    // Before the event (as the real clock is in the first minutes of an hour): nothing yet, whatever the hour.
    vi.setSystemTime(at(0.25))
    await job.run(context(), new AbortController().signal)
    expect(await listAlerts(context())).toEqual([])
    vi.setSystemTime(at(1))
    await job.run(context(), new AbortController().signal)
    expect(await listAlerts(context())).toMatchObject([{ rule: 'new-token', firstAt: at(1).toISOString() }])
  })

  it('finds the alerts about an editor by the account\'s id, never by a name other text contains', async () => {
    const [al] = await test.owner.insert(tables.teamMembers).values({ email: 'al@example.org', name: 'Al', role: 'editor' }).returning()
    const bob = await user('bob@example.org')
    // Text with "Al" in it, by and about nobody called Al.
    await audit('packages.install', 'Already installed: the Alerts helper', at(0.5), undefined, { actorId: bob.id, actorName: 'Bob' })
    // A token Al made, and a role change done to Al by Bob.
    await audit('tokens.manage', 'Created read token Feed', at(0.5), undefined, { actorId: al!.id, actorName: 'Al', targetType: 'token', targetId: 'tok-1' })
    await audit('team.manage', 'Updated user al@example.org', at(0.5), { changes: { customRole: { from: null, to: 'reviewer' } } }, { actorId: bob.id, actorName: 'Bob', targetType: 'team-member', targetId: al!.id })
    expect((await checkAlerts(context(), at(1))).sort()).toEqual(['admins', 'new-token', 'packages'])

    const records = personalDataSources().find(source => source.key === 'security-records')!
    const found = await records.find(context(), 'al@example.org', [], []) as { kind: string, rule: string }[]
    expect(found.filter(record => record.kind === 'alert').map(record => record.rule).sort()).toEqual(['admins', 'new-token'])
    // Bob did the module install and the role change.
    const bobs = await records.find(context(), 'bob@example.org', [], []) as { kind: string, rule: string }[]
    expect(bobs.map(record => record.rule).sort()).toEqual(['admins', 'packages'])
    // Someone else entirely: nothing.
    expect(await records.find(context(), 'ed@example.org', [], [])).toEqual([])
  })
})
