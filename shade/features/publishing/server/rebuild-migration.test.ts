import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../../../kernel/db/migration-testing'
import { TEST_DATABASE_URL } from '../../../kernel/db/testing'

/*
 * Rebuild and build (migration 0018, naming pull request 9, decisions 0004 point 18, 0013 and 0017): a database migrated
 * up to 0017, with the actions, refusals and a frontend as they were written before, then the migration. Every
 * `deploy.*` becomes its `rebuild.*` or `build.report`, nothing else changes, and the frontend keeps its build hook
 * and how its last rebuild went.
 */

const EDITOR = '22222222-2222-4222-8222-222222222222'

describe.skipIf(!TEST_DATABASE_URL)('rebuild and build renamed (migration 0018)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0018_publishing_rebuild_and_build_renamed')
    await before.query(`insert into custom_roles (key, name, actions) values
      ('builds', 'Builds', '["media.read", "deploy.read", "deploy.trigger", "deploy.request", "deploy.report", "deployment.other"]'),
      ('none', 'None', '[]')`)
    await before.query(`insert into team_members (id, email, name, role, custom_role) values ('${EDITOR}', 'editor@example.test', 'Eddy Editor', 'editor', 'builds')`)
    await before.query(`insert into audit_log (actor_id, action, target_type, target_id, summary, meta, via) values
      ('${EDITOR}', 'deploy.trigger', 'deploy', 'a', 'Requested a deploy of the site', null, 'admin'),
      (null, 'deploy.report', 'deploy', 'b', 'The build reported success', null, 'api'),
      ('${EDITOR}', 'media.update', 'media', 'c', 'Changed the alt text', null, 'admin')`)
    await before.query(`insert into permission_refusals (actor_id, hour, count, last_action) values ('${EDITOR}', date_trunc('hour', now()), 2, 'deploy.report')`)
    await before.query(`insert into plugin_refusals (plugin, hour, count, last_action) values ('site-builder', date_trunc('hour', now()), 1, 'deploy.request')`)
    await before.query(`insert into frontends (name, origin, deploy_webhook_url, last_deploy_at, last_deploy_ok, last_deploy_error) values
      ('App', 'https://app.example.test', 'https://hooks.example.test/build', '2026-10-20T10:00:00Z', false, 'The webhook answered 500')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('renames every deploy action, in custom roles, the audit log and both kinds of refusal', async () => {
    expect(await before.query(`select key, actions from custom_roles order by key`)).toEqual([
      { key: 'builds', actions: ['media.read', 'rebuild.read', 'rebuild.trigger', 'rebuild.request', 'build.report', 'deployment.other'] },
      { key: 'none', actions: [] }
    ])
    expect(await before.query(`select action, summary from audit_log order by target_id`)).toEqual([
      { action: 'rebuild.trigger', summary: 'Requested a deploy of the site' },
      { action: 'build.report', summary: 'The build reported success' },
      { action: 'media.update', summary: 'Changed the alt text' }
    ])
    expect(await before.query(`select last_action from permission_refusals`)).toEqual([{ last_action: 'build.report' }])
    expect(await before.query(`select last_action from plugin_refusals`)).toEqual([{ last_action: 'rebuild.request' }])
  })

  it('keeps a frontend\'s build hook and its last rebuild under the new names', async () => {
    expect(await before.query(`select build_hook_url, last_rebuild_at::text as at, last_rebuild_ok, last_rebuild_error from frontends`)).toEqual([
      { build_hook_url: 'https://hooks.example.test/build', at: '2026-10-20 10:00:00+00', last_rebuild_ok: false, last_rebuild_error: 'The webhook answered 500' }
    ])
  })
})
