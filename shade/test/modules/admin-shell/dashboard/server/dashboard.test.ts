import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { listAudit } from '../../../../../modules/audit/audit/server/audit.ts'
import { getDashboardLayout, resetDashboardLayout, saveDashboardLayout } from '../../../../../modules/admin-shell/dashboard/server/dashboard.ts'
import type { DashboardCard } from '../../../../../modules/admin-shell/dashboard/shared/dashboard.ts'
import { loadEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { contextBeforeQuery, hold, waitingOrSettled } from '../../../../testing/interleave.ts'
import { testContext } from '../../../../testing/context.ts'

const card = (id: string, extra: Partial<DashboardCard> = {}): DashboardCard => ({ card: id, size: 'small', ...extra })

describe('dashboard layouts', () => {
  let test: TestDatabase
  let adminId = ''
  let editorId = ''
  let otherId = ''

  beforeAll(async () => {
    test = await createTestDatabase()
    // A module that is installed, with a widget that has settings.
    await loadEntryProbe(test, {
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
    const rows = await test.owner.insert(tables.teamMembers).values([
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
    await test.owner.delete(tables.dashboardLayouts)
    await test.owner.delete(tables.auditLog)
  })

  const withActor = (actor: Actor | null): ServiceContext => testContext(test.db, { actor, via: 'api' })
  const as = (id: string, role: 'admin' | 'editor') => withActor({ id, role, name: role })
  const admin = () => as(adminId, 'admin')
  const editor = () => as(editorId, 'editor')

  it('gives the built-in layout when nothing is stored', async () => {
    expect(await getDashboardLayout(editor())).toEqual({ cards: [], source: 'built-in', hasDefault: false })
  })

  it('saves a member\'s own layout and reads it back, audited', async () => {
    const cards = [card('core:greeting', { size: 'wide' }), card('shop:orders', { size: 'medium', settings: { any: 1 } })]
    expect(await saveDashboardLayout(editor(), { cards, scope: 'own' })).toEqual({ cards, source: 'own', hasDefault: false })
    expect(await getDashboardLayout(editor())).toMatchObject({ cards, source: 'own' })
    const { items } = await listAudit(admin(), {})
    expect(items).toEqual([expect.objectContaining({ action: 'dashboard.update', targetType: 'dashboard', targetId: editorId })])
  })

  it('saving again replaces the layout', async () => {
    await saveDashboardLayout(editor(), { cards: [card('core:greeting')], scope: 'own' })
    await saveDashboardLayout(editor(), { cards: [card('core:inbox')], scope: 'own' })
    expect((await getDashboardLayout(editor())).cards).toEqual([card('core:inbox')])
    expect(await test.owner.select().from(tables.dashboardLayouts)).toHaveLength(1)
  })

  it('saves two first layouts at once one after the other, never a database error (concurrency pass)', async () => {
    // The first save inserted its row and is held before its audit entry; the second, from another tab, starts then.
    const held = hold()
    const first = saveDashboardLayout(contextBeforeQuery(editor(), 'insert', tables.auditLog, held.wait), { cards: [card('core:greeting')], scope: 'own' })
    await held.reached
    const second = saveDashboardLayout(editor(), { cards: [card('core:inbox')], scope: 'own' })
    await waitingOrSettled(test.db, second)
    held.release()
    await first
    expect((await second).cards).toEqual([card('core:inbox')])
    expect(await test.owner.select().from(tables.dashboardLayouts)).toHaveLength(1)
  })

  it('needs settings.update for the default, which editors without a layout of their own then see', async () => {
    await expect(saveDashboardLayout(editor(), { cards: [card('core:greeting')], scope: 'default' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await saveDashboardLayout(admin(), { cards: [card('core:greeting')], scope: 'default' })
    await saveDashboardLayout(admin(), { cards: [card('core:inbox')], scope: 'default' })
    expect(await test.owner.select().from(tables.dashboardLayouts)).toHaveLength(1)
    expect(await getDashboardLayout(editor())).toEqual({ cards: [card('core:inbox')], source: 'default', hasDefault: true })
    await expect(resetDashboardLayout(editor(), 'default')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('lets a member\'s own layout win over the default, and reset own falls back to it', async () => {
    await saveDashboardLayout(admin(), { cards: [card('core:greeting')], scope: 'default' })
    await saveDashboardLayout(editor(), { cards: [card('core:inbox')], scope: 'own' })
    expect(await getDashboardLayout(editor())).toMatchObject({ source: 'own', hasDefault: true, cards: [card('core:inbox')] })
    expect(await resetDashboardLayout(editor(), 'own')).toEqual({ cards: [card('core:greeting')], source: 'default', hasDefault: true })
  })

  it('resets the default, audited', async () => {
    await saveDashboardLayout(admin(), { cards: [card('core:greeting')], scope: 'default' })
    expect(await resetDashboardLayout(admin(), 'default')).toEqual({ cards: [], source: 'built-in', hasDefault: false })
    const { items } = await listAudit(admin(), { action: 'dashboard.reset' })
    expect(items).toEqual([expect.objectContaining({ targetType: 'dashboard', targetId: 'default' })])
  })

  it('never shows another member\'s layout', async () => {
    await saveDashboardLayout(editor(), { cards: [card('core:inbox')], scope: 'own' })
    expect(await getDashboardLayout(as(otherId, 'editor'))).toMatchObject({ source: 'built-in', cards: [] })
    await resetDashboardLayout(as(otherId, 'editor'), 'own')
    expect((await getDashboardLayout(editor())).source).toBe('own')
  })

  it('refuses more than 24 cards and bad card ids', async () => {
    const many = Array.from({ length: 25 }, (_, index) => card(`core:m${index}`))
    await expect(saveDashboardLayout(editor(), { cards: many, scope: 'own' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await saveDashboardLayout(editor(), { cards: many.slice(0, 24), scope: 'own' })
    for (const bad of ['greeting', 'Core:greeting', 'core:', ':x', 'a:b:c']) {
      await expect(saveDashboardLayout(editor(), { cards: [card(bad)], scope: 'own' })).rejects.toMatchObject({ code: 'VALIDATION' })
    }
  })

  it('refuses settings on a core card', async () => {
    await expect(saveDashboardLayout(editor(), { cards: [card('core:greeting', { settings: { a: 1 } })], scope: 'own' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'cards.0.settings' })] })
  })

  it('checks an installed plugin widget\'s settings against its fields, and keeps those of plugins that are not installed', async () => {
    await expect(saveDashboardLayout(editor(), { cards: [card('entry-probe:recent', { settings: { limit: 50 } })], scope: 'own' }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [expect.objectContaining({ path: 'cards.0.settings.limit' })] })
    const saved = await saveDashboardLayout(editor(), {
      cards: [card('entry-probe:recent', { settings: { limit: 5 } }), card('gone:thing', { settings: { x: 'kept' } })],
      scope: 'own'
    })
    expect(saved.cards).toEqual([card('entry-probe:recent', { settings: { limit: 5 } }), card('gone:thing', { settings: { x: 'kept' } })])
  })

  it('is for team members in person only', async () => {
    const forbidden = { code: 'FORBIDDEN' }
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'package', name: 'package:x', plugin: 'x' }))).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'admin', name: 'token', token: { kind: 'read', actions: [] } }))).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor({ id: adminId, role: 'admin', name: 'auto', token: { kind: 'automation', actions: ['content.read'] } }))).rejects.toMatchObject(forbidden)
    await expect(saveDashboardLayout(withActor({ id: '00000000-0000-0000-0000-000000000000', role: 'system', name: 'system' }), { cards: [], scope: 'own' })).rejects.toMatchObject(forbidden)
    await expect(getDashboardLayout(withActor(null))).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
