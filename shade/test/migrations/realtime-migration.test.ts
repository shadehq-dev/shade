import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * `live` is renamed `realtime` (migration 0060, decision 0049 point 9.1): a database migrated up to 0059, with the
 * feature switch, capability states and untrusted plugins' manifests as SHADE wrote them before, then the migration.
 * Each stored `live` becomes `realtime`; the audit log and names that only look alike stay as they are.
 */

const route = (path: string, extra: Record<string, unknown> = {}) => ({ method: 'GET', path, auth: 'public', rateLimit: { limit: 60, windowMs: 60_000 }, ...extra })

describe.skipIf(!TEST_DATABASE_URL)('live renamed to realtime (migration 0060)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0060_realtime_renamed')
    await before.query(`insert into feature_switches (name, enabled) values ('live', false), ('notify', false)`)
    await before.query(`insert into plugin_capabilities (plugin, capability, state, reason) values
      ('shop', 'live', 'skipped', 'admin'), ('shop', 'kv', 'active', null), ('cards', 'live', 'active', null)`)
    const cards = {
      format: 1, name: 'cards', version: '1.0.0', description: 'Cards',
      capabilities: { live: {}, kv: { need: 'optional' } },
      routes: [route('/orders/:id', { live: 'order:{id}' }), route('/live')]
    }
    const plain = { format: 1, name: 'plain', version: '1.0.0', description: 'Plain', capabilities: { kv: {} }, routes: [route('/live')] }
    await before.query(`insert into untrusted_plugins (name, version, manifest, code) values
      ('cards', '1.0.0', '${JSON.stringify(cards)}', 'export default {}'),
      ('plain', '1.0.0', '${JSON.stringify(plain)}', 'export default {}')`)
    await before.query(`insert into audit_log (action, target_type, target_id, summary, via) values ('features.disable', 'feature', 'live', 'Switched off live updates', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('moves the feature switch row, and leaves the others', async () => {
    expect(await before.query(`select name, enabled from feature_switches order by name`)).toEqual([
      { name: 'notify', enabled: false },
      { name: 'realtime', enabled: false }
    ])
  })

  it('renames the capability in plugins\' capability states, keeping their state and reason', async () => {
    expect(await before.query(`select plugin, capability, state, reason from plugin_capabilities order by plugin, capability`)).toEqual([
      { plugin: 'cards', capability: 'realtime', state: 'active', reason: null },
      { plugin: 'shop', capability: 'kv', state: 'active', reason: null },
      { plugin: 'shop', capability: 'realtime', state: 'skipped', reason: 'admin' }
    ])
  })

  it('renames an untrusted plugin\'s capability and route topics in its stored manifest, in order, and nothing else', async () => {
    const rows = await before.query<{ name: string, manifest: Record<string, unknown> }>(`select name, manifest from untrusted_plugins order by name`)
    expect(rows[0]!.manifest).toEqual({
      format: 1, name: 'cards', version: '1.0.0', description: 'Cards',
      capabilities: { realtime: {}, kv: { need: 'optional' } },
      routes: [route('/orders/:id', { realtime: 'order:{id}' }), route('/live')]
    })
    expect(rows[1]!.manifest).toEqual({ format: 1, name: 'plain', version: '1.0.0', description: 'Plain', capabilities: { kv: {} }, routes: [route('/live')] })
  })

  it('leaves past audit rows as they were written', async () => {
    expect(await before.query(`select target_id, summary from audit_log where action = 'features.disable'`)).toEqual([{ target_id: 'live', summary: 'Switched off live updates' }])
  })
})
