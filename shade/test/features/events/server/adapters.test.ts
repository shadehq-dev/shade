import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import { loadModules } from '../../../../exports/installed-all.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { asModule, inTransaction, systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import { memoryCoordination } from '../../../../kernel/coordination/memory.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { defineModule } from '../../../../kernel/modules/define.ts'
import { validateModule } from '../../../../kernel/modules/loader.ts'
import { setInstalledModuleSwitch } from '../../../../kernel/modules/switch.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { recordError } from '../../../../features/errors/server/index.ts'
import type { ErrorGroup } from '../../../../features/errors/shared/index.ts'
import { emit, runInEvent, subscribe } from '../../../../features/events/server/index.ts'
import { erasePersonalData, findPersonalData } from '../../../../features/privacy/server/privacy.ts'
import { realtimeChannel } from '../../../../features/realtime/server/updates.ts'

/*
 * The adapters of the event bus (decision 0014 point 6) that need no feature of their own: realtime topics from
 * events, the error log's immediate event, and what the events keep of a person.
 */

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Test only',
  emits: { 'order.paid': { description: 'An order was paid', data: z.object({ order: z.string(), email: z.string() }) } },
  capabilities: { realtime: {} },
  realtime: { events: { 'shop.order.paid': event => `order:${(event.data as { order: string }).order}` } }
})

const forwarded: string[] = []
/** An error forwarder that fails: it must never report itself again. */
const forwarder = defineModule({
  name: 'forwarder',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { subscribe: {} },
  on: {
    'errors.error.reported': {
      delivery: 'immediate',
      repair: 'the next occurrence of the error is sent',
      handler: async (_ctx, event) => {
        forwarded.push((event.data as { group: ErrorGroup }).group.message)
        throw new Error('The forwarding service is down')
      }
    }
  }
})

describe('the bus\'s adapters (decision 0014)', () => {
  let test: TestDatabase
  const coordination = memoryCoordination()
  const heard: string[] = []
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([shop, forwarder], { db: test.db, migrate: false, modulesDir: '.' })
    await coordination.messages.subscribe(realtimeChannel('shop', 'order:A-1'), message => void heard.push(message.kind))
  })
  afterAll(async () => {
    await loadModules([], { db: test.db, migrate: false, modulesDir: '.' })
    setInstalledModuleSwitch([], [])
    await test.drop()
  })
  beforeEach(async () => {
    heard.length = 0
    setInstalledModuleSwitch(['shop', 'forwarder'], ['shop', 'forwarder'])
    await test.owner.delete(tables.events)
  })
  const ctx = (): ServiceContext => systemContext({ db: test.db, actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, via: 'cli', log, messages: coordination.messages } as unknown as ServiceContext, 'test')
  const pay = () => inTransaction(asModule(ctx(), 'shop'), tx => emit(tx, 'order.paid', { type: 'order', id: 'A-1' }, { order: 'A-1', email: 'Klant@Example.org' }))

  it('tells the pages of a topic an event maps to that it changed, right after the commit', async () => {
    await pay()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(heard).toEqual(['changed'])
    expect(() => validateModule({ ...shop, realtime: { events: { orderPaid: 'order' } } } as never)).toThrow(/is not an event's full name|must be a function/)
  })

  it('writes errors.error.reported for each record, heard immediately only, outside any chain of events', async () => {
    const reported: string[] = []
    subscribe('errors.error.reported', 'test.adapters', (_ctx, event) => void reported.push((event.data as { occurrence: string }).occurrence), { delivery: 'immediate', repair: 'a test: nothing to repair' })
    expect(() => subscribe('errors.error.reported', 'test.durable', async () => {})).toThrow('heard immediately only')
    expect(() => validateModule({ name: 'odd', version: '1.0.0', description: 'Odd', capabilities: { subscribe: {} }, on: { 'errors.error.reported': async () => {} } } as never)).toThrow('heard immediately only')
    // Recorded while a subscriber handles the eighth event of a chain: still recorded, as a chain of its own.
    await runInEvent({ id: '00000000-0000-4000-8000-000000000001', depth: 7 }, () => recordError(ctx(), { source: 'job', scope: 'test', error: new Error('Deep in a chain') }))
    expect(reported).toEqual(['new'])
    const [event] = await test.owner.select().from(tables.events)
    expect(event).toMatchObject({ name: 'errors.error.reported', depth: 0, parentId: null })
  })

  it('records nothing for an errors.error.reported handler that throws, so a broken forwarder never reports itself', async () => {
    forwarded.length = 0
    await test.owner.delete(tables.errorLog)
    await recordError(ctx(), { source: 'api', error: new Error('Saving failed') })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(forwarded).toEqual(['Saving failed'])
    expect(await test.owner.select().from(tables.errorLog)).toMatchObject([{ source: 'api', message: 'Saving failed', count: 1 }])
  })

  it('finds and erases the events that name a person', async () => {
    await pay()
    const found = await findPersonalData(ctx(), { email: 'klant@example.org' })
    expect(JSON.stringify(found)).toContain('shop.order.paid')
    await erasePersonalData(ctx(), { email: 'klant@example.org' })
    expect(await test.owner.select().from(tables.events)).toEqual([])
  })
})
