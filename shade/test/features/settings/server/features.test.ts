import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import '../../../../exports/features.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import * as tables from '../../../../exports/tables.ts'
import { isFeatureOn, offFeatures, optionalFeatures, setFeatureSwitch } from '../../../../kernel/features.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { log } from '../../../../kernel/log.ts'
import { resetPermissions } from '../../../../kernel/permissions.ts'
import type { Messages, ShadeChannel, ShadeMessage } from '../../../../kernel/ports.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { listFeatures, listOffFeatures, refreshFeatureSwitch, setFeature } from '../../../../features/settings/server/features.ts'

/*
 * The switch per optional feature (decision 0032, point 5): off is a row in `feature_switches`, audited, announced to
 * the other containers, and read again into the kernel's switch (kernel/features.ts).
 */
describe.skipIf(!TEST_DATABASE_URL)('switching optional features', () => {
  let test: TestDatabase
  let published: [ShadeChannel, ShadeMessage][]
  beforeEach(async () => {
    test = await createTestDatabase()
    published = []
    setFeatureSwitch([])
  })
  afterEach(async () => {
    setFeatureSwitch([])
    resetPermissions()
    await test.drop()
  })

  const messages: Messages = {
    publish: async (channel, message) => void published.push([channel, message]),
    subscribe: async () => async () => {}
  }
  const context = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: role },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    messages
  })
  const auditOf = () => test.db.select({ action: tables.auditLog.action, targetType: tables.auditLog.targetType, targetId: tables.auditLog.targetId })
    .from(tables.auditLog).where(eq(tables.auditLog.targetType, 'feature'))

  it('lists the eight optional features, all on at first', async () => {
    const list = await listFeatures(context())
    expect(list.map(feature => feature.name).sort()).toEqual(['calendars', 'data', 'files', 'forms', 'live', 'notify', 'payments', 'webhooks'])
    expect(list.every(feature => feature.enabled)).toBe(true)
    expect(optionalFeatures().sort()).toEqual(['calendars', 'data', 'files', 'forms', 'live', 'notify', 'payments', 'webhooks'])
  })

  it('switches a feature off and on, audits both, announces both and keeps its rows', async () => {
    const ctx = context()
    const off = await setFeature(ctx, 'forms', { enabled: false })
    expect(off.find(feature => feature.name === 'forms')?.enabled).toBe(false)
    expect(isFeatureOn('forms')).toBe(false)
    expect(offFeatures()).toEqual(['forms'])
    expect(published).toEqual([['features', { kind: 'disabled' }]])
    expect(await listOffFeatures(ctx)).toEqual(['forms'])
    expect(await test.db.select().from(tables.featureSwitches)).toMatchObject([{ name: 'forms', enabled: false }])

    await setFeature(ctx, 'forms', { enabled: true })
    expect(isFeatureOn('forms')).toBe(true)
    expect(published.at(-1)).toEqual(['features', { kind: 'enabled' }])
    expect(await auditOf()).toEqual([
      { action: 'features.disable', targetType: 'feature', targetId: 'forms' },
      { action: 'features.enable', targetType: 'feature', targetId: 'forms' }
    ])
  })

  it('does nothing, and says nothing, when the feature already is as asked', async () => {
    await setFeature(context(), 'payments', { enabled: true })
    expect(published).toEqual([])
    expect(await auditOf()).toEqual([])
    await setFeature(context(), 'payments', { enabled: false })
    await setFeature(context(), 'payments', { enabled: false })
    expect(published).toHaveLength(1)
    expect(await auditOf()).toHaveLength(1)
  })

  it('refuses a feature that is not optional, and one that does not exist', async () => {
    for (const required of ['audit', 'team', 'settings', 'errors', 'privacy', 'retention', 'entries', 'publishing', 'fields']) {
      await expect(setFeature(context(), required, { enabled: false })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    await expect(setFeature(context(), 'kernel', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setFeature(context(), 'nothing', { enabled: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(setFeature(context(), 'forms', { enabled: 'no' } as never)).rejects.toMatchObject({ code: 'VALIDATION' })
    expect(await test.db.select().from(tables.featureSwitches)).toEqual([])
    expect(published).toEqual([])
  })

  it('is for admins: an editor and a visitor are refused, a signed-in editor may only read which are off', async () => {
    await expect(setFeature(context('editor'), 'forms', { enabled: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(listFeatures(context('editor'))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    const visitor = Object.create(context(), { actor: { value: undefined } }) as ServiceContext
    await expect(setFeature(visitor, 'forms', { enabled: false })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(listOffFeatures(visitor)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await setFeature(context(), 'live', { enabled: false })
    expect(await listOffFeatures(context('editor'))).toEqual(['live'])
  })

  it('reads the switch again from Postgres, as a container does at start, on a message and every 60 seconds', async () => {
    await setFeature(context(), 'webhooks', { enabled: false })
    setFeatureSwitch([])
    expect(isFeatureOn('webhooks')).toBe(true)
    await refreshFeatureSwitch(test.db)
    expect(isFeatureOn('webhooks')).toBe(false)
  })

  it('ignores a stored row for a feature that cannot be switched off', async () => {
    await test.db.insert(tables.featureSwitches).values([{ name: 'audit', enabled: false }, { name: 'files', enabled: false }])
    await refreshFeatureSwitch(test.db)
    expect(offFeatures()).toEqual(['files'])
    expect(isFeatureOn('audit')).toBe(true)
  })
})
