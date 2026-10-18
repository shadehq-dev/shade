import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../../../platform/actor'
import type { ServiceContext } from '../../../platform/context'
import * as tables from '../../../exports/tables'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks, type HookRunner } from '../../../platform/hooks'
import { listActions, setCustomRoles } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { isAssignable } from '../../users/shared/roles'
import { personalDataSources } from '../../privacy/server/privacy'
import { purgeExpired, retentionTargets } from '../../retention/server/retention'
import { countPermissionRefusal, listErrors, recordError, reportSiteError, setErrorResolved, SITE_GROUPS_PER_HOUR } from './errors'

const HOUR = 60 * 60 * 1000

describe.skipIf(!TEST_DATABASE_URL)('the error log (decision 0054)', () => {
  let test: TestDatabase
  let heard: { occurrence: string, count: number }[]
  beforeEach(async () => {
    test = await createTestDatabase()
    heard = []
  })
  afterEach(async () => {
    await test.drop()
  })

  const hooks: HookRunner = {
    run: async (_ctx, name, payload) => {
      if (name === 'onErrorReported') {
        const { group, occurrence } = payload as { group: { count: number }, occurrence: string }
        heard.push({ occurrence, count: group.count })
      }
    }
  }
  const context = (actor: Actor | null = null): ServiceContext => ({
    db: test.db,
    actor,
    via: 'admin',
    storage: undefined as never,
    deploy: { request: () => {}, flush: async () => {} },
    hooks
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
    expect(await test.db.select().from(tables.errorLogHours)).toHaveLength(2)
    expect(heard).toEqual([{ occurrence: 'new', count: 1 }, { occurrence: 'repeat', count: 2 }])

    // Another place, another group.
    await recordError(context(), { source: 'job', scope: 'retention.purge', error: new RangeError('Too far') }, now)
    expect((await listErrors(context(admin), {}, now)).total).toBe(2)
  })

  it('opens a resolved group again when its error happens again', async () => {
    const group = (await recordError(context(), { source: 'api', error: sameError() }))!
    const resolved = await setErrorResolved(context(admin), group.id, { resolved: true })
    expect(resolved.resolvedAt).not.toBeNull()
    expect((await listErrors(context(admin), {})).items).toEqual([])
    expect((await listErrors(context(admin), { status: 'resolved' })).items).toHaveLength(1)
    const [audit] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'errors.resolve'))
    expect(audit).toMatchObject({ targetType: 'error', targetId: group.id })

    const again = await recordError(context(), { source: 'api', error: sameError() })
    expect(again).toMatchObject({ id: group.id, resolvedAt: null, count: 2, reopenedAt: expect.any(String) })
    expect(heard.at(-1)).toEqual({ occurrence: 'reopened', count: 2 })
    expect((await listErrors(context(admin), { status: 'open' })).items).toHaveLength(1)
  })

  it('stores nothing personal: no body, no address, no query string', async () => {
    // What a failed request might carry: a body and a header with an email address, an IP, a token in the URL.
    const error = new Error('Insert failed for {"email":"ann@example.org","note":"call me"} from 203.0.113.9')
    await recordError(context(), { source: 'api', error, request: { id: 'r', method: 'POST', path: '/api/v1/visitor/forms/x/submit?email=ann@example.org&token=shd_abc' } })
    await reportSiteError(context(), { message: 'Failed for bob@example.org', stack: 'Error: x\n    at send (https://example.org/app.js?session=abc:1:2)', path: '/contact?email=bob@example.org#form' })
    const stored = JSON.stringify(await test.db.select().from(tables.errorLog))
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
    await test.db.insert(tables.errorLog).values(Array.from({ length: SITE_GROUPS_PER_HOUR }, (_, index) => ({
      fingerprint: `seed-${index}`, source: 'site', name: 'Error', message: `seed ${index}`, version: '0.1.0', firstSeenAt: now, lastSeenAt: now
    })))
    await reportSiteError(context(), { message: 'random one', path: '/' }, now)
    await reportSiteError(context(), { message: 'random two', path: '/' }, now)
    const groups = await test.db.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'SiteErrorOverflow'))
    expect(groups).toMatchObject([{ count: 2, source: 'site' }])
    // The error the log already had is still counted on its own group, not in the overflow.
    await reportSiteError(context(), { name: 'TypeError', message: 'cart is undefined', path: '/winkel' }, now)
    const [known] = await test.db.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'TypeError'))
    expect(known).toMatchObject({ count: 2, message: 'cart is undefined' })
    expect((await test.db.select().from(tables.errorLog).where(eq(tables.errorLog.name, 'SiteErrorOverflow')))[0]!.count).toBe(2)
    // A site report is checked like any input.
    await expect(reportSiteError(context(), { message: '', path: 'no-slash' })).rejects.toMatchObject({ code: 'VALIDATION' })
  })

  it('shows the log to admins only, and changes it only with errors.manage', async () => {
    const group = (await recordError(context(), { source: 'api', error: sameError() }))!
    await expect(listErrors(context(null), {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listErrors(context(editor), {})).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(setErrorResolved(context(editor), group.id, { resolved: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    // An admin's read token reads, but never changes anything.
    const readToken: Actor = { ...admin, readOnly: true }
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
    await countPermissionRefusal(test.db, editor, 'settings.update', now)
    await countPermissionRefusal(test.db, editor, 'users.manage', new Date(now.getTime() + 60_000))
    await countPermissionRefusal(test.db, editor, 'users.manage', new Date(now.getTime() + HOUR))
    // Not a user's id (a test's made-up actor): nothing to count against, nothing thrown.
    await countPermissionRefusal(test.db, { id: 'not-a-uuid' }, 'x.y', now)
    const rows = await test.db.select().from(tables.permissionRefusals).orderBy(tables.permissionRefusals.hour)
    expect(rows).toMatchObject([{ actorId: editor.id, count: 2, lastAction: 'users.manage' }, { actorId: editor.id, count: 1 }])
  })

  it('keeps groups 30 days by default (at least 7), and registers that the log holds no personal data', async () => {
    expect(retentionTargets().find(target => target.key === 'error-log')).toMatchObject({ defaultDays: 30, minDays: 7 })
    expect(personalDataSources().find(source => source.key === 'error-log')).toMatchObject({ keepReason: 'privacy.kinds.errorLogKept' })
    const old = new Date(Date.now() - 40 * 24 * HOUR)
    await recordError(context(), { source: 'api', error: new Error('long ago') }, old)
    await recordError(context(), { source: 'api', error: sameError() })
    await countPermissionRefusal(test.db, editor, 'x.y', old)
    const deleted = await purgeExpired({ ...context(admin), hooks: noopHooks })
    expect(deleted['error-log']).toBe(2)
    expect(await test.db.select().from(tables.errorLog)).toHaveLength(1)
    expect(await test.db.select().from(tables.errorLogHours)).toHaveLength(1)
  })
})
