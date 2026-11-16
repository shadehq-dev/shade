import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * The capability `events` is renamed `subscribe` (migration 0068, decision 0051): a database migrated up to 0067, with
 * plugins' capability states as SHADE wrote them before, then the migration. Each stored `events` becomes `subscribe`;
 * other capabilities and the audit log stay as they are.
 */

describe.skipIf(!TEST_DATABASE_URL)('events renamed to subscribe (migration 0068)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0068_subscribe_capability_renamed')
    await before.query(`insert into plugin_capabilities (plugin, capability, state, reason) values
      ('shop', 'events', 'skipped', 'admin'), ('shop', 'webhooks', 'active', null), ('stock', 'events', 'active', null)`)
    await before.query(`insert into audit_log (action, target_type, target_id, summary, via) values ('plugins.capabilities', 'plugin', 'shop', 'Switched off events', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('renames the capability in plugins\' capability states, keeping their state and reason', async () => {
    expect(await before.query(`select plugin, capability, state, reason from plugin_capabilities order by plugin, capability`)).toEqual([
      { plugin: 'shop', capability: 'subscribe', state: 'skipped', reason: 'admin' },
      { plugin: 'shop', capability: 'webhooks', state: 'active', reason: null },
      { plugin: 'stock', capability: 'subscribe', state: 'active', reason: null }
    ])
  })

  it('leaves past audit rows as they were written', async () => {
    expect(await before.query(`select summary from audit_log where action = 'plugins.capabilities'`)).toEqual([{ summary: 'Switched off events' }])
  })
})
