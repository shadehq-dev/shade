import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { listAudit } from '../../../../features/audit/server/audit.ts'
import { getDashboardLayout, resetDashboardLayout, saveDashboardLayout } from '../../../../features/dashboard/server/dashboard.ts'
import type { DashboardModule } from '../../../../features/dashboard/shared/dashboard.ts'
import { loadEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../testing/interleave.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'

const module = (id: string, extra: Partial<DashboardModule> = {}): DashboardModule => ({ module: id, size: 'small', ...extra })

describe.skipIf(!TEST_DATABASE_URL)('dashboard layouts', () => {
  let test: TestDatabase
  let adminId = ''
  let editorId = ''
  let otherId = ''

  beforeAll(async () => {
    test = await createTestDatabase()
    // A plugin that is installed, with a widget that has settings.
    await loadEntryProbe(test.db, {
      extend: {
        admin: {
          widgets: [{
            id: 'recent',
            label: 'Recent',
            file: 'admin/Recent.vue',
            requires: 'content.read',
            settings: [{ kind: 'number', name: 'limit', label: 'Limit', min: 1, max: 10 }]
          }]
        }
      }
    })
    const rows = await test.db.insert(tables.teamMembers).values([
      { email: 'admin@example.org', name: 'Admin', role: 'admin' },
      { email: 'ed@example.org', name: 'Ed', role: 'editor' },
      { email: 'ola@example.org', name: 'Ola', role: 'editor' }
    ]).returning()
    adminId = rows[0]!.id
    editorId = rows[1]!.id
    otherId = rows[2]!.id
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    await test.db.delete(tables.dashboardLayouts)
    await test.db.delete(tables.auditLog)
  })

  const withActor = (actor: Actor | null): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor,
    via: 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })
  const as = (id: string, role: 'admin' | 'editor') => withActor({ id, role, name: role })
  const admin = () => as(adminId, 'admin')
  const editor = () => as(editorId, 'editor')

  it('gives the built-in layout when nothing is stored', async () => {
    expect(await getDashboardLayout(editor())).toEqual({ modules: [], source: 'built-in', hasDefault: false })
  })

  it('saves a member\'s own layout and reads it back, audited', async () => {
    const modules = [module('core:greeting', { size: 'wide' }), module('shop:orders', { size: 'medium', settings: { any: 1 } })]
    expect(await saveDashboardLayout(editor(), { modules, scope: 'own' })).toEqual({ modules, source: 'own', hasDefault: false })
    expect(await getDashboardLayout(editor())).toMatchObject({ modules, source: 'own' })
    const { items } = await listAudit(admin(), {})
    expect(items).toEqual([expect.objectContaining({ action: 'dashboard.update', targetType: 'dashboard', targetId: editorId })])
  })

  it('saving again replaces the layout', async () => {
    await saveDashboardLayout(editor(), { modules: [module('core:greeting')], scope: 'own' })
    await saveDashboardLayout(editor(), { modules: [module('core:inbox')], scope: 'own' })
    expect((await getDashboardLayout(editor())).modules).toEqual([module('core:inbox')])
    expect(await test.db.select().from(tables.dashboardLayouts)).toHaveLength(1)
  })

  it('saves two first layouts at once one after the other, never a database error (concurrency pass)', async () => {
    // The first save inserted its row and is held before its audit entry; the second, from another tab, starts then.
    const held = hold()
    const first = saveDashboardLayout(contextBeforeQuery(editor(), 'insert', tables.auditLog, held.wait), { modules: [module('core:greeting')], scope: 'own' })
    await held.reached
    const second = saveDashboardLayout(editor(), { modules: [module('core:inbox')], scope: 'own' })
    await waitingOrSettled(test.db, second)
    held.release()
    await first
    expect((await second).modules).toEqual([module('core:inbox')])
    expect(await test.db.select().from(tables.dashboardLayouts)).toHaveLength(1)
  })

  it('needs settings.update for the default, which editors without a layout of their own then see', async () => {
    await expect(saveDashboardLayout(editor(), { modules: [module('core:greeting')], scope: 'default' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await saveDashboardLayout(admin(), { modules: [module('core:greeting')], scope: 'default' })
    await saveDashboardLayout(admin(), { modules: [module('core:inbox')], scope: 'default' })
    expect(await test.db.select().from(tables.dashboardLayouts)).toHaveLength(1)
    expect(await getDashboardLayout(editor())).toEqual({ modules: [module('core:inbox')], source: 'default', hasDefault: true })
    await expect(resetDashboardLayout(editor(), 'default')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lets a member\'s own layout win over the default, and reset own falls back to it', async () => {
    await saveDashboardLayout(admin(), { modules: [module('core:greeting')], scope: 'default' })
    await saveDashboardLayout(editor(), { modules: [module('core:inbox')], scope: 'own' })
    expect(await getDashboardLayout(editor())).toMatchObject({ source: 'own', hasDefault: true, modules: [module('core:inbox')] })
    expect(await resetDashboardLayout(editor(), 'own')).toEqual({ modules: [module('core:greeting')], source: 'default', hasDefault: true })
  })

  it('resets the default, audited', async () => {
    await saveDashboardLayout(admin(), { modules: [module('core:greeting')], scope: 'default' })
    expect(await resetDashboardLayout(admin(), 'default')).toEqual({ modules: [], source: 'built-in', hasDefault: false })
    const { items } = await listAudit(admin(), { action: 'dashboard.reset' })
    expect(items).toEqual([expect.objectContaining({ targetType: 'dashboard', targetId: 'default' })])
  })

  it('never shows another member\'s layout', async () => {
    await saveDashboardLayout(editor(), { modules: [module('core:inbox')], scope: 'own' })
    expect(await getDashboardLayout(as(otherId, 'editor'))).toMatchObject({ source: 'built-in', modules: [] })
    await resetDashboardLayout(as(otherId, 'editor'), 'own')
    expect((await getDashboardLayout(editor())).source).toBe('own')
  })

  it('refuses more than 24 modules and bad module ids', async () => {
    const many = Array.from({ length: 25 }, (_, index) => module(`core:m${index}`))
    await expect(saveDashboardLayout(editor(), { modules: many, scope: 'own' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await saveDashboardLayout(editor(), { modules: many.slice(0, 24), scope: 'own' })
    for (const bad of ['greeting', 'Core:greeting', 'core:', ':x', 'a:b:c']) {
      await expect(saveDashboardLayout(editor(), { modules: [module(bad)], scope: 'own' })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('refuses settings on a core module', async () => {
    await expect(saveDashboardLayout(editor(), { modules: [module('core:greeting', { settings: { a: 1 } })], scope: 'own' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'modules.0.settings' })] })
  })

  it('checks an installed plugin widget\'s settings against its fields, and keeps those of plugins that are not installed', async () => {
    await expect(saveDashboardLayout(editor(), { modules: [module('entry-probe:recent', { settings: { limit: 50 } })], scope: 'own' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'modules.0.settings.limit' })] })
    const saved = await saveDashboardLayout(editor(), {
      modules: [module('entry-probe:recent', { settings: { limit: 5 } }), module('gone:thing', { settings: { x: 'kept' } })],
      scope: 'own'
    })
    expect(saved.modules).toEqual([module('entry-probe:recent', { settings: { limit: 5 } }), module('gone:thing', { settings: { x: 'kept' } })])
  })

  it('is for team members in person only', async () => {
    const forbidden = { code: 'FORBIDDEN' }
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'plugin', name: 'plugin:x', plugin: 'x' }))).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'admin', name: 'token', readOnly: true }))).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'admin', name: 'auto', automation: ['content.read'] }))).rejects.toMatchObject(forbidden)
    await expect(saveDashboardLayout(withActor({ id: '00000000-0000-0000-0000-000000000000', role: 'system', name: 'system' }), { modules: [], scope: 'own' })).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
