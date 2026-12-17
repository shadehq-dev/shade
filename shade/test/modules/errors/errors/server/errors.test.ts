import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { subscribe } from '../../../../../kernel/events/index.ts'
import { memoryCoordination } from '../../../../../kernel/coordination/memory.ts'
import type { Counters } from '../../../../../kernel/ports.ts'
import { listActions } from '../../../../../kernel/permissions.ts'
import { setCustomRoles, isAssignable } from '../../../../../modules/team/team/shared/roles.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { personalDataSources } from '../../../../../features/privacy/server/privacy.ts'
import { purgeExpired, retentionTargets } from '../../../../../features/retention/server/retention.ts'
import { listErrors, PLUGIN_PART_GROUPS_PER_HOUR, recordError, recordPermissionRefusal, reportModulePartError, reportSiteError, setErrorResolved, SITE_GROUPS_PER_HOUR } from '../../../../../modules/errors/errors/server/errors.ts'
import { log } from '../../../../../kernel/log.ts'
import { permissionRefused } from '../../../../../kernel/errors.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

// What a forwarder hears in `on` (decision 0014): the immediate event `errors.error.reported` written with each record.
let heard: { occurrence: string, count: number }[] = []
subscribe('errors.error.reported', 'test.errors-heard', (_ctx, event) => {
  const { group, occurrence } = event.data as { group: { count: number }, occurrence: string }
  heard.push({ occurrence, count: group.count })
}, { delivery: 'immediate', repair: 'a test: nothing to repair' })

const HOUR = 60 * 60 * 1000

describe('the error log (decision 0018)', () => {
  let test: TestDatabase
  let counters: Counters
  beforeEach(async () => {
    test = await createTestDatabase()
    ;({ counters } = memoryCoordination())
    heard = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: Actor | null = null): ServiceContext => asTestContext({
    db: test.db,
    log,
    trace,
    actor,
    via: 'admin',
    counters,
    files: undefined as never,
    rebuild: { request: () => {}, flush: async () => {} }
  })
  const admin: Actor = { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Admin' }
  const editor: Actor = { id: '11111111-1111-4111-8111-111111111111', role: 'editor', name: 'Ed' }

  /** The same error thrown twice from the same place. */
  const failing = (message: string) => {
    try {
      throw new TypeError(message)
    } catch (error) {
      return error
    }
  }
  const sameError = () => failing('Cannot read properties of undefined')

  it('groups the same error, counts it per hour and day, keeps the latest sample and tells the hook', async () => {
    const now = new Date('2026-10-18T10:30:00Z')
    const first = await recordError(context(), { source: 'api', error: sameError(), request: { id: 'req-1', method: 'post', path: '/api/pages?draft=1' } }, now)
    const second = await recordError(context(), { source: 'api', error: sameError(), request: { id: 'req-2', method: 'POST', path: '/api/pages' } }, new Date(now.getTime() + HOUR))
    expect(second!.id).toBe(first!.id)
    expect(second).toMatchObject({ source: 'api', name: 'TypeError', count: 2, requestId: 'req-2', method: 'POST', path: '/api/pages', version: expect.any(String), resolvedAt: null })
    expect(first!.path).toBe('/api/pages')
    expect(second!.daily.at(-1)).toBe(2)
    expect(await test.owner.select().from(tables.errorLogHours)).toHaveLength(2)
    expect(heard).toEqual([{ occurrence: 'new', count: 1 }, { occurrence: 'repeat', count: 2 }])

    // Another place, another group.
    await recordError(context(), { source: 'job', scope: 'retention.purge', error: new RangeError('Too far') }, now)
    expect((await listErrors(context(admin), {}, now)).total).toBe(2)
  })

  it('keeps a warning in a group of its own, an error by default, and lists either by level (decision 0018 point 2)', async () => {
    const now = new Date('2026-10-18T10:30:00Z')
    const error = await recordError(context(), { source: 'api', error: sameError() }, now)
    const warning = await recordError(context(), { source: 'api', error: sameError(), level: 'warning' }, now)
    expect(error!.level).toBe('error')
    expect(warning!.level).toBe('warning')
    // The same error as a warning never counts on, or reopens, the error's group.
    expect(warning!.id).not.toBe(error!.id)
    expect((await listErrors(context(admin), { level: 'warning' }, now)).items.map(group => group.id)).toEqual([warning!.id])
    expect((await listErrors(context(admin), { level: 'error' }, now)).items.map(group => group.id)).toEqual([error!.id])
    expect((await listErrors(context(admin), {}, now)).total).toBe(2)
  })

  it('opens a resolved group again when its error happens again', async () => {
    const group = (await recordError(context(), { source: 'api', error: sameError() }))!
    const resolved = await setErrorResolved(context(admin), group.id, { resolved: true })
    expect(resolved.resolvedAt).not.toBeNull()
    expect((await listErrors(context(admin), {})).items).toEqual([])
    expect((await listErrors(context(admin), { status: 'resolved' })).items).toHaveLength(1)
    const [audit] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'errors.resolve'))
    expect(audit).toMatchObject({ targetType: 'error', targetId: group.id })

    const again = await recordError(context(), { source: 'api', error: sameError() })
    expect(again).toMatchObject({ id: group.id, resolvedAt: null, count: 2, reopenedAt: expect.any(String) })
    expect(heard.at(-1)).toEqual({ occurrence: 'reopened', count: 2 })
    expect((await listErrors(context(admin), { status: 'open' })).items).toHaveLength(1)
  })

  it('leaves a group open when it happened again after the admin looked at it (concurrency pass)', async () => {
    const now = new Date('2026-10-18T10:30:00Z')
    const seen = (await recordError(context(), { source: 'api', error: sameError() }, now))!
    // The admin resolves what they saw; a new occurrence came in meanwhile.
    await recordError(context(), { source: 'api', error: sameError() }, new Date(now.getTime() + 1))
    expect(await setErrorResolved(context(admin), seen.id, { resolved: true, seenAt: seen.lastSeenAt }, now)).toMatchObject({ resolvedAt: null, count: 2 })
    expect(await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'errors.resolve'))).toEqual([])
    // What they saw was the latest: resolved.
    const latest = (await listErrors(context(admin), {}, now)).items[0]!
    expect((await setErrorResolved(context(admin), seen.id, { resolved: true, seenAt: latest.lastSeenAt }, now)).resolvedAt).not.toBeNull()
  })

  it('stores nothing personal: no body, no address, no query string', async () => {
    // What a failed request might carry: a body and a header with an email address, an IP, a token in the URL.
    const error = new Error('Insert failed for {"email":"ann@example.org","note":"call me"} from 203.0.113.9')
    await recordError(context(), { source: 'api', error, request: { id: 'r', method: 'POST', path: '/api/v1/account/forms/x/submit?email=ann@example.org&token=shd_abc' } })
    await reportSiteError(context(), { message: 'Failed for bob@example.org', stack: 'Error: x\n    at send (https://example.org/app.js?session=abc:1:2)', path: '/contact?email=bob@example.org#form' })
    const stored = JSON.stringify(await test.owner.select().from(tables.errorLog))
    for (const secret of ['ann@example.org', 'bob@example.org', '203.0.113.9', 'shd_abc', 'session=abc', 'token=']) expect(stored).not.toContain(secret)
    const site = (await listErrors(context(admin), { source: 'site' })).items[0]!
    expect(site).toMatchObject({ source: 'site', path: '/contact', method: null, requestId: null })
  })

  it('never throws, even when the database is gone', async () => {
    const gone = async () => {
      throw new Error('connection refused')
    }
    const broken = { ...context(), db: { transaction: gone } as never }
    await expect(recordError(broken, { source: 'api', error: new Error('x') })).resolves.toBeNull()
  })

  it('takes made-up site errors in one overflow group past the hourly limit, and keeps counting the groups it has', async () => {
    const now = new Date()
    // A real error of the site, from before the flood.
    await reportSiteError(context(), { name: 'TypeError', message: 'cart is undefined', path: '/winkel' }, new Date(now.getTime() - 2 * HOUR))
    await test.owner.insert(tables.errorLog).values(Array.from({ length: SITE_GROUPS_PER_HOUR }, (_, index) => ({
      fingerprint: `seed-${index}`, source: 'site', name: 'Error', message: `seed ${index}`, version: '0.1.0', firstSeenAt: now, lastSeenAt: now
    })))
    await reportSiteError(context(), { message: 'random one', path: '/' }, now)
    await reportSiteError(context(), { message: 'random two', path: '/' }, now)
    const groups = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'SiteErrorOverflow'))
    expect(groups).toMatchObject([{ count: 2, source: 'site' }])
    // The error the log already had is still counted on its own group, not in the overflow.
    await reportSiteError(context(), { name: 'TypeError', message: 'cart is undefined', path: '/winkel' }, now)
    const [known] = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'TypeError'))
    expect(known).toMatchObject({ count: 2, message: 'cart is undefined' })
    expect((await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'SiteErrorOverflow')))[0]!.count).toBe(2)
    // A site report is checked like any input.
    await expect(reportSiteError(context(), { message: '', path: 'no-slash' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('keeps the site build a report names as the latest sample’s release, and refuses one that is not a release name', async () => {
    await reportSiteError(context(), { message: 'cart is undefined', path: '/winkel', release: 'site@2026-11-17.1' })
    expect((await listErrors(context(admin), { source: 'site' })).items[0]).toMatchObject({ release: 'site@2026-11-17.1', count: 1 })
    // The next sample's build replaces it; the release is not part of the group.
    await reportSiteError(context(), { message: 'cart is undefined', path: '/winkel', release: 'site@2026-11-17.2' })
    expect((await listErrors(context(admin), { source: 'site' })).items[0]).toMatchObject({ release: 'site@2026-11-17.2', count: 2 })
    await reportSiteError(context(), { message: 'cart is undefined', path: '/winkel' })
    expect((await listErrors(context(admin), { source: 'site' })).items[0]).toMatchObject({ release: null, count: 3 })
    for (const release of ['site 1', 'site/1', '-x', 'x'.repeat(101)]) {
      await expect(reportSiteError(context(), { message: 'x', path: '/', release })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    // SHADE's own errors have none.
    await recordError(context(), { source: 'api', error: new Error('server side') })
    expect((await listErrors(context(admin), { source: 'api' })).items[0]).toMatchObject({ release: null })
  })

  describe('plugins’ admin parts (decision 0012)', () => {
    const known = (plugin: string, part: string, id: string) => plugin === 'slot-probe' && part === 'widget' && id === 'broken'
    const report = { plugin: 'slot-probe', part: 'widget' as const, id: 'broken', name: 'Error', message: 'The widget is broken on purpose', stack: 'Error: x\n    at setup (http://localhost/api/packages/server/slot-probe/0.1.0/admin-dist/admin/BrokenWidget.mjs:1:20)', path: '/collections/posts/1?token=secret#top' }

    it('records a failing widget as the module’s error, with the part as its scope and the admin’s path only', async () => {
      await reportModulePartError(context(editor), report, known)
      await reportModulePartError(context(admin), report, known)
      const [group] = await test.owner.select().from(tables.errorLog)
      expect(group).toMatchObject({ source: 'package:slot-probe', module: 'slot-probe', scope: 'widget broken', reported: 'browser', message: 'The widget is broken on purpose', path: '/collections/posts/1', count: 2 })
      // Who reported it is not kept: the log holds no personal data.
      expect(JSON.stringify(group)).not.toContain(editor.id)
      expect(JSON.stringify(group)).not.toContain('secret')
      expect((await listErrors(context(admin), { source: 'package:slot-probe' })).items).toHaveLength(1)
    })

    it('takes reports from signed-in editors only, of parts an installed plugin has, checked like any input', async () => {
      await expect(reportModulePartError(context(null), report, known)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      await expect(reportModulePartError(context({ id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:slot-probe', plugin: 'slot-probe' }), report, known)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(reportModulePartError(context(editor), { ...report, plugin: 'made-up' }, known)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(reportModulePartError(context(editor), { ...report, part: 'panel' }, known)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(reportModulePartError(context(editor), { ...report, part: 'page' as never }, known)).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(reportModulePartError(context(editor), { ...report, message: 'x'.repeat(1001) }, known)).rejects.toMatchObject({ code: 'VALIDATION' })
      await expect(reportModulePartError(context(editor), { ...report, path: 'no-slash' }, known)).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await test.owner.select().from(tables.errorLog)).toEqual([])
    })

    it('counts made-up errors past the hourly limit in one overflow group, and keeps counting the groups it has', async () => {
      const now = new Date()
      await reportModulePartError(context(editor), report, known, new Date(now.getTime() - 2 * HOUR))
      await test.owner.insert(tables.errorLog).values(Array.from({ length: PLUGIN_PART_GROUPS_PER_HOUR }, (_, index) => ({
        fingerprint: `part-${index}`, source: 'package:slot-probe', plugin: 'slot-probe', scope: 'widget broken', reported: 'browser', name: 'Error', message: `seed ${index}`, version: '0.1.0', firstSeenAt: now, lastSeenAt: now
      })))
      await reportModulePartError(context(editor), { ...report, message: 'made up one', stack: undefined }, known, now)
      await reportModulePartError(context(editor), { ...report, message: 'made up two', stack: undefined }, known, now)
      expect(await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'ModulePartErrorOverflow'))).toMatchObject([{ count: 2 }])
      await reportModulePartError(context(editor), report, known, now)
      const [first] = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.message, report.message))
      expect(first).toMatchObject({ count: 2 })
      // The overflow group's text is SHADE's own, so an alert may quote it.
      expect(await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.reported, 'server'))).toMatchObject([{ name: 'ModulePartErrorOverflow' }])
    })

    it('keeps a report apart from the module’s server-side groups: it never merges into one, overwrites its sample or reopens it', async () => {
      // A real error of the module's server code, with the same name and message an editor's report will have.
      const server = (await recordError(context(), { source: 'package:slot-probe', plugin: 'slot-probe', scope: 'shop.onOrder', error: { name: 'Error', message: 'widget broken' }, request: { path: '/api/orders/x' } }))!
      await setErrorResolved(context(admin), server.id, { resolved: true })
      // The same name and message, and the same part's report again: one group of its own, counted there.
      for (let i = 0; i < 2; i++) await reportModulePartError(context(editor), { plugin: 'slot-probe', part: 'widget', id: 'broken', name: 'Error', message: 'widget broken', path: '/x' }, known)
      const [kept] = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.id, server.id))
      expect(kept).toMatchObject({ count: 1, scope: 'shop.onOrder', path: '/api/orders/x', reported: 'server', resolvedAt: expect.any(Date), reopenedAt: null })
      const reports = await test.owner.select().from(tables.errorLog).where(eq(tables.errorLog.reported, 'browser'))
      expect(reports).toMatchObject([{ source: 'package:slot-probe', scope: 'widget broken', path: '/x', count: 2 }])
      expect(reports[0]!.fingerprint).not.toBe(kept!.fingerprint)
      // A browser's groups say so, for the Errors screen and the forwarders (errors.error.reported).
      const listed = (await listErrors(context(admin), { source: 'package:slot-probe', status: 'all' })).items
      expect(listed.map(group => [group.scope, group.reported]).sort()).toEqual([['shop.onOrder', 'server'], ['widget broken', 'browser']])
    })

    it('keeps every part’s reports in groups of their own', async () => {
      const knowsAll = () => true
      await reportModulePartError(context(editor), { ...report, stack: undefined }, knowsAll)
      await reportModulePartError(context(editor), { ...report, stack: undefined, part: 'panel' }, knowsAll)
      await reportModulePartError(context(editor), { ...report, stack: undefined, part: 'settings', id: 'general' }, knowsAll)
      expect((await test.owner.select().from(tables.errorLog)).map(group => group.scope).sort()).toEqual(['panel broken', 'settings general', 'widget broken'])
    })
  })

  it('marks the groups browsers wrote: site errors as they come', async () => {
    await reportSiteError(context(), { message: 'cart is undefined', path: '/winkel' })
    await recordError(context(), { source: 'api', error: sameError() })
    expect((await test.owner.select().from(tables.errorLog)).map(group => [group.source, group.reported]).sort()).toEqual([['api', 'server'], ['site', 'browser']])
    expect((await listErrors(context(admin), { source: 'site' })).items[0]).toMatchObject({ reported: 'browser' })
  })

  it('shows the log to admins only, and changes it only with errors.manage', async () => {
    const group = (await recordError(context(), { source: 'api', error: sameError() }))!
    await expect(listErrors(context(null), {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listErrors(context(editor), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setErrorResolved(context(editor), group.id, { resolved: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An admin's read token reads, but never changes anything.
    const readToken: Actor = { ...admin, token: { kind: 'read', actions: [] } }
    expect((await listErrors(context(readToken), {})).total).toBe(1)
    await expect(setErrorResolved(context(readToken), group.id, { resolved: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // No custom role can be given errors.read or errors.manage.
    expect(isAssignable('errors.read')).toBe(false)
    expect(isAssignable('errors.manage')).toBe(false)
    // An editor with every assignable action still cannot resolve.
    const everything: Actor = { ...editor, customRole: 'all' }
    setCustomRoles([{ key: 'all', actions: listActions().filter(isAssignable) }])
    try {
      await expect(setErrorResolved(context(everything), group.id, { resolved: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      setCustomRoles([])
    }
    expect((await setErrorResolved(context(admin), group.id, { resolved: true })).resolvedAt).not.toBeNull()
    await expect(setErrorResolved(context(admin), '00000000-0000-4000-8000-000000000999', { resolved: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('counts permission refusals per actor per hour', async () => {
    const now = new Date('2026-10-18T10:05:00Z')
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: editor, action: 'settings.update' }, now)
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: editor, action: 'team.manage' }, new Date(now.getTime() + 60_000))
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: editor, action: 'team.manage' }, new Date(now.getTime() + HOUR))
    // Not a user's id (a test's made-up actor): nothing to count against, nothing thrown.
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: { ...editor, id: 'not-a-uuid' }, action: 'x.y' }, now)
    const rows = await test.owner.select().from(tables.permissionRefusals).orderBy(tables.permissionRefusals.hour)
    expect(rows).toMatchObject([{ actorId: editor.id, count: 2, lastAction: 'team.manage' }, { actorId: editor.id, count: 1 }])
  })

  it('audits the first permission refusal of an account in an hour, with the reason, and only counts the rest (plan F2)', async () => {
    const [row] = await test.owner.insert(tables.teamMembers).values({ email: 'ed@example.org', name: 'Ed', role: 'editor' }).returning()
    const ed: Actor = { id: row!.id, role: 'editor', name: 'Ed' }
    const now = new Date('2026-10-18T10:05:00Z')
    for (let i = 0; i < 1000; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: ed, action: 'settings.update', reason: 'not-granted', via: 'admin' }, now)
    const [counted] = await test.owner.select().from(tables.permissionRefusals)
    expect(counted).toMatchObject({ actorId: ed.id, count: 1000 })
    const entries = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'refusal.permission'))
    expect(entries).toMatchObject([{ actorId: ed.id, actorName: 'Ed', targetType: 'action', targetId: 'settings.update', summary: 'Refused "settings.update": not-granted', meta: { action: 'settings.update', reason: 'not-granted' }, via: 'admin' }])
    // The next hour is a new window: one more entry.
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: ed, action: 'team.manage' }, new Date(now.getTime() + HOUR))
    expect(await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'refusal.permission'))).toHaveLength(2)
  })

  it('audits a module acting as itself once an hour as its own refusal, never as an account\'s', async () => {
    const now = new Date('2026-10-18T10:05:00Z')
    for (let i = 0; i < 5; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'capability.network', reason: 'not declared' }, now)
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'feed', action: 'package.off', reason: 'switched-off' }, now)
    const entries = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'refusal.package')).orderBy(tables.auditLog.targetId)
    expect(entries).toMatchObject([
      { actorId: null, actorModule: 'feed', targetType: 'package', targetId: 'feed', meta: { action: 'package.off', reason: 'switched-off' }, via: 'api' },
      { actorId: null, actorModule: 'shop', targetType: 'package', targetId: 'shop', summary: 'Refused the shop plugin "capability.network": not declared' }
    ])
    expect(await test.owner.select().from(tables.permissionRefusals)).toEqual([])
  })

  it('records a module\'s refusal that failed its job, with the reason assertCan gave', async () => {
    const refused = permissionRefused('collections.posts.publish', 'Module "shop" may not', { plugin: 'shop', reason: 'not-granted' })
    await recordError(context(), { source: 'api', error: refused })
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'refusal.package'))
    expect(entry).toMatchObject({ targetId: 'shop', meta: { action: 'collections.posts.publish', reason: 'not-granted' }, via: 'admin' })
    expect(await test.owner.select().from(tables.moduleRefusals)).toMatchObject([{ module: 'shop', count: 1 }])
  })

  it('never throws and never audits when a refusal cannot be recorded', async () => {
    const failing = {
      insert: () => {
        throw new Error('database down')
      }
    } as unknown as typeof test.db
    const warned = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      await expect(recordPermissionRefusal({ db: failing }, { kind: 'package', plugin: 'shop', action: 'capability.kv' })).resolves.toBeUndefined()
      expect(warned).toHaveBeenCalled()
    } finally {
      warned.mockRestore()
    }
    expect(await test.owner.select().from(tables.auditLog)).toEqual([])
  })

  it('keeps groups 30 days by default (at least 7), and registers that the log holds no personal data', async () => {
    expect(retentionTargets().find(target => target.key === 'error-log')).toMatchObject({ defaultDays: 30, minDays: 7 })
    expect(personalDataSources().find(source => source.key === 'error-log')).toMatchObject({ keepReason: 'privacy.kinds.errorLogKept' })
    const old = new Date(Date.now() - 40 * 24 * HOUR)
    await recordError(context(), { source: 'api', error: new Error('long ago') }, old)
    await recordError(context(), { source: 'api', error: sameError() })
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: editor, action: 'x.y' }, old)
    const deleted = await purgeExpired({ ...context(admin) })
    expect(deleted['error-log']).toBe(2)
    expect(await test.owner.select().from(tables.errorLog)).toHaveLength(1)
    expect(await test.owner.select().from(tables.errorLogHours)).toHaveLength(1)
  })
})
