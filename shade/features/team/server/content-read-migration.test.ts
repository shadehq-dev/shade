import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../../../kernel/db/migration-testing'
import { TEST_DATABASE_URL } from '../../../kernel/db/testing'

/*
 * Reading published content is `content.read` (migration 0019, naming pull request 10, decision 0004 point 18): a
 * database migrated up to 0018, with custom roles and refusals as they were written before, then the migration.
 * `site.read` becomes `content.read` where it is stored, and nothing else changes.
 */

const EDITOR = '22222222-2222-4222-8222-222222222222'

describe.skipIf(!TEST_DATABASE_URL)('site.read renamed to content.read (migration 0019)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0019_team_content_read_renamed')
    await before.query(`insert into custom_roles (key, name, actions) values
      ('reader', 'Reader', '["site.read", "media.read", "shop.site.read"]'),
      ('media', 'Media', '["media.read", "media.upload"]'),
      ('none', 'None', '[]')`)
    await before.query(`insert into team_members (id, email, name, role, custom_role) values ('${EDITOR}', 'editor@example.test', 'Eddy Editor', 'editor', 'reader')`)
    await before.query(`insert into permission_refusals (actor_id, hour, count, last_action) values ('${EDITOR}', date_trunc('hour', now()), 2, 'site.read')`)
    await before.query(`insert into plugin_refusals (plugin, hour, count, last_action) values ('reader', date_trunc('hour', now()), 1, 'site.read'), ('other', date_trunc('hour', now()), 1, 'media.read')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('renames site.read in custom roles, in place, and nothing that only ends with it', async () => {
    expect(await before.query(`select key, actions from custom_roles order by key`)).toEqual([
      { key: 'media', actions: ['media.read', 'media.upload'] },
      { key: 'none', actions: [] },
      { key: 'reader', actions: ['content.read', 'media.read', 'shop.site.read'] }
    ])
  })

  it('renames it in both kinds of refusal', async () => {
    expect(await before.query(`select last_action from permission_refusals`)).toEqual([{ last_action: 'content.read' }])
    expect(await before.query(`select plugin, last_action from plugin_refusals order by plugin`)).toEqual([
      { plugin: 'other', last_action: 'media.read' },
      { plugin: 'reader', last_action: 'content.read' }
    ])
  })
})
