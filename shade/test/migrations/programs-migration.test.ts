import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'

/*
 * The client's services are programs (migration 0061, decision 0049, batch A5): a database migrated up to 0060 with a
 * service, its token, its audit entries, refusals, a capability state, the alert rule and its switch, a queued erase
 * and an error of the feature, as SHADE wrote them before; then the migration. Each stored name moves; summaries and look-alikes stay.
 */

describe.skipIf(!TEST_DATABASE_URL)('services renamed to programs (migration 0061)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0061_programs_renamed')
    const [admin] = await before.query<{ id: string }>(`insert into team_members (email, name, role) values ('ann@example.org', 'Ann', 'admin') returning id`)
    const [token] = await before.query<{ id: string }>(`insert into api_tokens (name, token_hash, prefix, kind, user_id, actions)
      values ('model', 'hash-model', 'shd_mod', 'service', '${admin!.id}', '["content.read"]') returning id`)
    await before.query(`insert into api_tokens (name, token_hash, prefix, kind, user_id) values ('site', 'hash-site', 'shd_sit', 'read', '${admin!.id}')`)
    await before.query(`insert into services (name, description, declaration, image_digest, status, approved_by, approved_at, token_id)
      values ('model', 'A model', '{"name":"model"}', 'sha256:${'a'.repeat(64)}', 'approved', '${admin!.id}', now(), '${token!.id}'),
             ('draft', 'Waiting', '{"name":"draft"}', 'sha256:${'b'.repeat(64)}', 'pending', null, null, null)`)
    await before.query(`insert into audit_log (actor_name, action, target_type, target_id, summary, via) values
      ('Ann', 'services.approve', 'service', 'model', 'Approved the service model', 'admin'),
      ('service:model', 'entries.create', 'entry', 'e1', 'Created an entry', 'api'),
      ('Ann', 'settings.update', 'provider', 'email', 'Changed the email settings', 'admin')`)
    await before.query(`insert into permission_refusals (actor_id, hour, count, last_action) values ('${admin!.id}', date_trunc('hour', now()), 1, 'services.manage')`)
    await before.query(`insert into plugin_refusals (plugin, hour, count, last_action) values
      ('shop', date_trunc('hour', now()), 2, 'capability.services'), ('cards', date_trunc('hour', now()), 1, 'capability.network')`)
    await before.query(`insert into plugin_capabilities (plugin, capability, state, reason) values ('shop', 'services', 'active', null), ('shop', 'kv', 'active', null)`)
    await before.query(`insert into security_alerts (rule, items) values ('services', '[]')`)
    await before.query(`insert into provider_settings (name, settings) values ('alerts', '{"rules":{"services":false,"plugins":true}}')`)
    await before.query(`insert into queue_outbox (queue, payload) values ('services.erase-accounts', '{"userIds":["u1"]}'), ('email.send', '{}')`)
    await before.query(`insert into error_log (fingerprint, source, feature, name, message, version) values
      ('f1', 'job', 'services', 'Error', 'The host was not reachable', '0.1.0'), ('f2', 'job', 'email', 'Error', 'SMTP down', '0.1.0')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('renames the table and its status type, keeping every row and its token', async () => {
    expect(await before.query(`select name, status::text as status, token_id is not null as "hasToken" from programs order by name`)).toEqual([
      { name: 'draft', status: 'pending', hasToken: false },
      { name: 'model', status: 'approved', hasToken: true }
    ])
    expect(await before.query(`select to_regclass('public.services') as old`)).toEqual([{ old: null }])
    expect(await before.query(`select conname from pg_constraint where conrelid = 'programs'::regclass and contype in ('p', 'f') order by conname`)).toEqual([
      { conname: 'programs_approved_by_team_members_id_fk' },
      { conname: 'programs_pkey' },
      { conname: 'programs_token_id_api_tokens_id_fk' }
    ])
  })

  it('renames the token kind, and leaves the other kinds', async () => {
    expect(await before.query(`select name, kind::text as kind from api_tokens order by name`)).toEqual([
      { name: 'model', kind: 'program' },
      { name: 'site', kind: 'read' }
    ])
  })

  it('renames the audit actions, their target type and a program\'s actor name, and keeps summaries and other rows', async () => {
    expect(await before.query(`select actor_name, action, target_type, summary from audit_log order by action`)).toEqual([
      { actor_name: 'program:model', action: 'entries.create', target_type: 'entry', summary: 'Created an entry' },
      { actor_name: 'Ann', action: 'programs.approve', target_type: 'program', summary: 'Approved the service model' },
      { actor_name: 'Ann', action: 'settings.update', target_type: 'provider', summary: 'Changed the email settings' }
    ])
  })

  it('renames the refusals, the capability state, the alert rule, its switch, the queued erase and the error log feature', async () => {
    expect(await before.query(`select last_action from permission_refusals`)).toEqual([{ last_action: 'programs.manage' }])
    expect(await before.query(`select plugin, last_action from plugin_refusals order by plugin`)).toEqual([
      { plugin: 'cards', last_action: 'capability.network' },
      { plugin: 'shop', last_action: 'capability.programs' }
    ])
    expect(await before.query(`select capability from plugin_capabilities order by capability`)).toEqual([{ capability: 'kv' }, { capability: 'programs' }])
    expect(await before.query(`select rule from security_alerts`)).toEqual([{ rule: 'programs' }])
    expect(await before.query(`select settings from provider_settings where name = 'alerts'`)).toEqual([{ settings: { rules: { programs: false, plugins: true } } }])
    expect(await before.query(`select queue from queue_outbox order by queue`)).toEqual([{ queue: 'email.send' }, { queue: 'programs.erase-accounts' }])
    expect(await before.query(`select fingerprint, feature from error_log order by fingerprint`)).toEqual([{ fingerprint: 'f1', feature: 'programs' }, { fingerprint: 'f2', feature: 'email' }])
  })
})
