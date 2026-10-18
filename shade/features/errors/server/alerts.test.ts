// Users tells email which language an editor chose (registered at load, as in the API).
import '../../users/server/kept-data'
import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../../../platform/actor'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import type { EmailDriver } from '../../email/server/drivers/types'
import { ALERT_THROTTLE_MS, checkAlerts, FAILED_SIGN_IN_BURST, getAlertRules, listAlerts, REFUSAL_SURGE, updateAlertRules } from './alerts'
import { countPermissionRefusal, recordError } from './errors'

const MINUTE = 60_000

describe.skipIf(!TEST_DATABASE_URL)('security alerts (decision 0054)', () => {
  let test: TestDatabase
  let sent: Parameters<EmailDriver['send']>[0][]
  /** Every test's clock: the job looked last at T, the events happen after it. */
  let T: number
  beforeEach(async () => {
    test = await createTestDatabase()
    sent = []
    // Ten minutes into an hour, so a test's events share the hour the refusals are counted in.
    T = Math.floor(Date.now() / (60 * MINUTE)) * 60 * MINUTE + 10 * MINUTE
    await test.db.insert(tables.serviceSettings).values({
      name: 'email',
      settings: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: '' } }
    })
    await test.db.insert(tables.users).values([
      { email: 'anna@example.org', name: 'Anna', role: 'admin', locale: 'nl' },
      { email: 'bob@example.org', name: 'Bob', role: 'admin', locale: 'en' },
      { email: 'old@example.org', name: 'Old', role: 'admin', active: false },
      { email: 'ed@example.org', name: 'Ed', role: 'editor' }
    ])
    await checkAlerts(context(), new Date(T))
  })
  afterEach(async () => {
    await test.drop()
  })

  const at = (minutes: number) => new Date(T + minutes * MINUTE)
  const system: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'errors.alerts' }
  function context(actor: Actor | null = system): ServiceContext {
    return {
      db: test.db,
      actor,
      via: 'cli',
      storage: undefined as never,
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks,
      mail: { send: async (message) => {
        sent.push(message)
      } }
    }
  }
  /** An audit entry at a given time, as the service that did it would have written it. */
  const audit = (action: string, summary: string, when: Date, meta?: Record<string, unknown>) =>
    test.db.insert(tables.auditLog).values({ action, targetType: 'test', summary, meta: meta ?? null, via: 'admin', createdAt: when })

  it('emails every active admin about a burst of failed sign-ins, in their language, once per hour', async () => {
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('users.login-failed', 'Failed sign-in', at(0.5), { email: `user${i % 3}@example.org`, ipHash: 'h' })
    expect(await checkAlerts(context(), at(1))).toEqual(['failed-sign-ins'])
    expect(sent.map(message => message.to).flat().sort()).toEqual(['anna@example.org', 'bob@example.org'])
    expect(sent.find(message => message.to.includes('anna@example.org'))!.subject).toContain('Veel mislukte aanmeldingen')
    expect(sent.find(message => message.to.includes('bob@example.org'))!.text).toContain('10 failed sign-ins in the last 15 minutes, for 3 accounts')
    // No address of the accounts tried ends up in the alert or the email.
    expect(JSON.stringify([sent, await listAlerts(context())])).not.toContain('user0@example.org')

    // More of the same within the hour: counted on the same alert, no second email.
    for (let i = 0; i < 3; i++) await audit('users.login-failed', 'Failed sign-in', at(1.5), { email: 'x@example.org' })
    expect(await checkAlerts(context(), at(2))).toEqual([])
    expect(sent).toHaveLength(2)
    expect(await listAlerts(context())).toMatchObject([{ rule: 'failed-sign-ins', count: 13, emailedAt: expect.any(String) }])

    // After the hour, a new burst raises (and emails) a new alert.
    const later = (T + ALERT_THROTTLE_MS) / MINUTE - T / MINUTE + 5
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count; i++) await audit('users.login-failed', 'Failed sign-in', at(later - 1), { email: 'y@example.org' })
    expect(await checkAlerts(context(), at(later))).toEqual(['failed-sign-ins'])
    expect(sent).toHaveLength(4)
    expect(await listAlerts(context())).toHaveLength(2)
  })

  it('stays quiet below a burst, and for a burst it saw before', async () => {
    for (let i = 0; i < FAILED_SIGN_IN_BURST.count - 1; i++) await audit('users.login-failed', 'Failed sign-in', at(0.5), { email: 'a@example.org' })
    expect(await checkAlerts(context(), at(1))).toEqual([])
    // Burst reached at 1.5 and raised; at the next check nothing is new: no repeat count.
    await audit('users.login-failed', 'Failed sign-in', at(1.5), { email: 'a@example.org' })
    expect(await checkAlerts(context(), at(2))).toEqual(['failed-sign-ins'])
    expect(await checkAlerts(context(), at(3))).toEqual([])
    expect(await listAlerts(context())).toMatchObject([{ count: 1 }])
  })

  it('raises the rules over audited events: rate limits, tokens, plugins, admins', async () => {
    for (let i = 0; i < 3; i++) await audit('protection.rate-limited', 'Refused requests to auth.login', at(0.5))
    await audit('tokens.manage', 'Created read token Site for ed@example.org', at(0.5))
    await audit('tokens.manage', 'Revoked token Old', at(0.5))
    await audit('plugins.limit', 'Stopped the uploaded plugin shop: over its memory cap', at(0.5))
    await audit('users.manage', 'Updated user ed@example.org', at(0.5), { changes: { role: { from: 'editor', to: 'admin' } } })
    await audit('users.manage', 'Updated user ed@example.org', at(0.5), { changes: { name: { from: 'Ed', to: 'Eddie' } } })
    await audit('users.manage', 'Created user new@example.org (admin)', at(0.5), { email: 'new@example.org', role: 'admin' })
    expect((await checkAlerts(context(), at(1))).sort()).toEqual(['admins', 'new-token', 'plugins', 'rate-limited'])
    const alerts = await listAlerts(context())
    expect(alerts.find(alert => alert.rule === 'new-token')).toMatchObject({ count: 1, items: ['Created read token Site for [email]'] })
    expect(alerts.find(alert => alert.rule === 'admins')).toMatchObject({ count: 2 })
    expect(alerts.find(alert => alert.rule === 'plugins')!.items[0]).toContain('shop')
    // Each new alert is in the audit log.
    expect((await test.db.select().from(tables.auditLog)).filter(entry => entry.action === 'errors.alert')).toHaveLength(4)
  })

  it('raises a surge of permission refusals and a new error group', async () => {
    const [ed] = await test.db.select().from(tables.users).where(eq(tables.users.email, 'ed@example.org'))
    for (let i = 0; i < REFUSAL_SURGE - 1; i++) await countPermissionRefusal(test.db, ed!, 'settings.update', at(0.5))
    await recordError(context(null), { source: 'api', error: new Error('Something broke') }, at(0.5))
    expect(await checkAlerts(context(), at(1))).toEqual(['new-error'])
    await countPermissionRefusal(test.db, ed!, 'settings.update', at(1.5))
    expect(await checkAlerts(context(), at(2))).toEqual(['permission-refusals'])
    const alerts = await listAlerts(context())
    expect(alerts.find(alert => alert.rule === 'permission-refusals')!.items[0]).toBe(`${REFUSAL_SURGE} refused actions this hour by Ed (editor), the last one settings.update`)
    expect(alerts.find(alert => alert.rule === 'new-error')!.items[0]).toBe('api: Error: Something broke')
  })

  it('skips rules an admin switched off, and lists alerts without email when it is not set up', async () => {
    const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }
    expect((await getAlertRules(context(admin))).rules.every(rule => rule.on)).toBe(true)
    await updateAlertRules(context(admin), { rules: { 'new-error': false } })
    expect((await getAlertRules(context(admin))).rules.find(rule => rule.rule === 'new-error')!.on).toBe(false)
    const [entry] = (await test.db.select().from(tables.auditLog)).filter(row => row.action === 'settings.update')
    expect(entry).toMatchObject({ targetId: 'alerts', meta: { changed: { 'new-error': false } } })

    await recordError(context(null), { source: 'api', error: new Error('Quiet') }, at(0.5))
    await audit('plugins.install', 'Installed the plugin shop 1.0.0', at(0.5))
    await test.db.delete(tables.serviceSettings).where(eq(tables.serviceSettings.name, 'email'))
    expect(await checkAlerts(context(), at(1))).toEqual(['plugins'])
    expect(sent).toEqual([])
    expect(await listAlerts(context())).toMatchObject([{ rule: 'plugins', emailedAt: null }])
  })

  it('refuses everyone but admins', async () => {
    const editor: Actor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' }
    const readToken: Actor = { ...system, readOnly: true }
    await expect(listAlerts(context(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(getAlertRules(context(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(checkAlerts(context(editor))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // Switching alerts off is a change: never by a read token, never by an editor.
    await expect(updateAlertRules(context(readToken), { rules: { 'new-error': false } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateAlertRules(context(editor), { rules: { 'new-error': false } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateAlertRules(context(), { rules: { 'no-such-rule': false } as never })).rejects.toMatchObject({ code: 'VALIDATION' })
  })
})
