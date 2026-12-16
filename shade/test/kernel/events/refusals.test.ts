import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { systemActor } from '../../../kernel/actor.ts'
import { memoryCoordination } from '../../../kernel/coordination/memory.ts'
import { systemContext, inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import type { ShadeModule } from '../../../kernel/modules/define.ts'
import { validateModule } from '../../../kernel/modules/loader.ts'
import { log } from '../../../kernel/log.ts'
import {
  AUDIT_RECORD,
  emitEvent,
  emitImmediate,
  recordModuleRefusal,
  recordRefusal,
  REFUSAL_RECORDED,
  runInEvent,
  subscribe,
  type RefusalContext, type RefusalRecord
} from '../../../kernel/events/index.ts'
// The audit module: its in-transaction subscriber writes the audit record, its immediate one the refusal's entry.
import '../../../modules/audit/audit/server/audit.ts'
// The errors module: its immediate subscriber keeps the refusal's surge counts per hour.
import { recordPermissionRefusal } from '../../../modules/errors/errors/server/errors.ts'

/*
 * Refusals on the bus (decision 0018 point 6, RS4d): `kernel.refusal.recorded` is an immediate-only event outside any
 * transaction — never stored in `events`, never durable, never heard by a plugin or a webhook, never part of a chain.
 * The kernel's `recordRefusal` emits it; the audit module's immediate subscriber writes the entry (one for the first
 * refusal of a subject in its window, on the counters port) and the errors module's keeps the hour's exact count of
 * permission and plugin refusals. Recording never throws and never changes the answer.
 */

describe('a refusal on the bus (decision 0018 point 6)', () => {
  let test: TestDatabase
  let counters: ReturnType<typeof memoryCoordination>['counters']
  beforeAll(async () => {
    test = await createTestDatabase()
    ;({ counters } = memoryCoordination())
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.events, tables.auditLog, tables.permissionRefusals, tables.moduleRefusals]) await test.owner.delete(table)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: null, via: 'api', log, counters } as unknown as ServiceContext, 'probe')
  const entries = () => test.owner.select().from(tables.auditLog)
  const refusal = (subject: string, windowMs: number | null = 60_000): RefusalRecord => ({
    kind: 'rate-limit',
    subject,
    windowMs,
    via: 'api',
    action: 'protection.rate-limited',
    targetType: 'route',
    targetId: 'probe',
    summary: 'Refused requests to probe'
  })

  it('makes 1,000 refusals of one subject in a window one entry, and records the next window and another subject', async () => {
    const now = Date.UTC(2026, 10, 18, 10, 0, 30)
    const written = await Promise.all(Array.from({ length: 1000 }, () => recordRefusal(ctx(), refusal('route:client-a'), now)))
    expect(written.filter(Boolean)).toHaveLength(1000)
    expect(await entries()).toHaveLength(1)

    await recordRefusal(ctx(), refusal('route:client-b'), now)
    await recordRefusal(ctx(), refusal('route:client-a'), now + 60_000)
    expect(await entries()).toHaveLength(3)
  })

  it('keeps the hour\'s exact count of permission refusals while auditing the first of the hour once', async () => {
    const [member] = await test.owner.insert(tables.teamMembers).values({ email: 'ed@example.org', name: 'Ed', role: 'editor' }).returning()
    const ed = { id: member!.id, role: 'editor', name: 'Ed' } as const
    const now = new Date('2026-10-18T10:05:00Z')
    for (let i = 0; i < 1000; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: ed, action: 'settings.update', reason: 'not-granted', via: 'admin' }, now)
    const [counted] = await test.owner.select().from(tables.permissionRefusals)
    expect(counted).toMatchObject({ actorId: ed.id, count: 1000, lastAction: 'settings.update' })
    const rows = await entries()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'refusal.permission', actorId: ed.id, actorName: 'Ed', targetType: 'action', targetId: 'settings.update', summary: 'Refused "settings.update": not-granted', meta: { action: 'settings.update', reason: 'not-granted' }, via: 'admin' })
    // The next hour is a new window: one more entry, and the count of the new hour kept apart.
    await recordPermissionRefusal({ db: test.db, counters }, { kind: 'permission', actor: ed, action: 'team.manage' }, new Date(now.getTime() + 60 * 60_000))
    expect(await entries()).toHaveLength(2)
    expect(await test.owner.select().from(tables.permissionRefusals)).toHaveLength(2)
  })

  it('counts a plugin acting as itself per hour, and audits its first refusal of the hour', async () => {
    const now = new Date('2026-10-18T10:05:00Z')
    for (let i = 0; i < 5; i++) await recordPermissionRefusal({ db: test.db, counters }, { kind: 'package', plugin: 'shop', action: 'capability.network', reason: 'not declared' }, now)
    expect(await test.owner.select().from(tables.moduleRefusals)).toMatchObject([{ module: 'shop', count: 5 }])
    const rows = await entries()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'refusal.package', actorModule: 'shop', targetType: 'package', targetId: 'shop', summary: 'Refused the shop plugin "capability.network": not declared' })
    expect(await test.owner.select().from(tables.permissionRefusals)).toEqual([])
  })

  it('records every refusal without a window — every failed sign-in — with the reason kept', async () => {
    for (let i = 0; i < 3; i++) await recordRefusal(ctx(), { ...refusal('password', null), reason: 'wrong-password', action: 'team.login-failed', targetType: 'team-member', meta: { method: 'password' } })
    const rows = await entries()
    expect(rows).toHaveLength(3)
    expect(rows[0]!.meta).toEqual({ method: 'password', reason: 'wrong-password' })
    expect(rows[0]!.actorId).toBeNull()
  })

  it('never throws when it cannot record: a refusal while Postgres is down stands, and is logged', async () => {
    const warned = vi.spyOn(log, 'warn').mockImplementation(() => {})
    const down = { db: { transaction: () => Promise.reject(new Error('database down')) } } as unknown as RefusalContext
    await expect(recordRefusal(down, { ...refusal('password', null), reason: 'wrong-password', action: 'team.login-failed', targetType: 'team-member' })).resolves.toBe(true)
    expect(warned).toHaveBeenCalled()
    expect(await entries()).toEqual([])
    // A window marker without the counters is logged the same way: no entry, no throw.
    await expect(recordRefusal({ db: test.db }, refusal('route:client-b'))).resolves.toBe(true)
    expect(warned).toHaveBeenCalled()
    expect(await entries()).toEqual([])
  })

  it('is never stored in events and never part of a chain: emitEvent refuses it, and so does a subscriber\'s emission', async () => {
    await expect(inTransaction(ctx(), tx => emitEvent(tx, REFUSAL_RECORDED, { type: 'route', id: 'probe' }, refusal('route:client-a')))).rejects.toThrow('never stored')
    expect(await test.owner.select().from(tables.events)).toEqual([])
    await expect(runInEvent({ id: 'parent', depth: 0 }, () => emitImmediate(ctx(), REFUSAL_RECORDED, { type: 'route', id: 'probe' }, refusal('route:client-a')))).rejects.toThrow('never part of a chain')
    // An event that is not immediate-only is refused here too (the audit record is transaction-only), and an undeclared one.
    await expect(emitImmediate(ctx(), AUDIT_RECORD, { type: 'route', id: 'probe' }, {})).rejects.toThrow('not heard immediately only')
    await expect(emitImmediate(ctx(), 'probe.thing.happened', { type: 'thing', id: 't' }, {})).rejects.toThrow('is not declared')
  })

  it('refuses a plugin\'s `on` for the refusal, and a plugin\'s subscription to it', async () => {
    const plugin = { name: 'shop', version: '1.0.0', description: 'Listens', capabilities: { subscribe: {} }, on: { [REFUSAL_RECORDED]: async () => {} } } as ShadeModule
    expect(() => validateModule(plugin)).toThrow('heard by core alone')
    expect(() => subscribe(REFUSAL_RECORDED, 'package:shop:on:refusal.recorded', async () => {}, { delivery: 'immediate', repair: 'nothing', plugin: { name: 'shop', from: 'catalog' } })).toThrow('heard by core alone')
  })

  it('records a plugin\'s refusal as its own audit action, once per subject and window, and refuses another plugin\'s action', async () => {
    const pluginCtx = { db: test.db, counters, actor: systemActor('test'), via: 'api', plugin: 'pay-probe' } as unknown as ServiceContext
    const now = Date.UTC(2026, 10, 18, 10, 0, 30)
    const refused = { action: 'pay-probe.webhook-refused', subject: 'provider', summary: 'Refused a webhook', reason: 'unknown-id', windowMs: 60_000 }
    expect(await recordModuleRefusal(pluginCtx, refused, now)).toBe(true)
    expect(await recordModuleRefusal(pluginCtx, refused, now + 1000)).toBe(true)
    const rows = await entries()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ action: 'pay-probe.webhook-refused', targetType: 'package', targetId: 'pay-probe', meta: { reason: 'unknown-id' } })
    await expect(recordModuleRefusal(pluginCtx, { ...refused, action: 'other-probe.refused' }, now)).rejects.toThrow('own audit action')
    await expect(recordModuleRefusal({ ...pluginCtx, plugin: undefined } as ServiceContext, refused, now)).rejects.toThrow('context SHADE gave')
    await expect(recordModuleRefusal(pluginCtx, { ...refused, windowMs: 10 }, now)).rejects.toThrow('at least a minute')
  })
})
