import { cpSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Database } from './index'
import { runMigrations } from './migrate'
import { TEST_DATABASE_URL } from './testing'

/*
 * The team and users rename (migration 0011, naming pull requests 6 and 7, decisions 0004 point 18, 0006 and 0011):
 * a database migrated up to 0010, with rows as they were written before (the team in `users`, users in `visitors`,
 * custom roles holding both kinds of action, memberships, the audit log, settings), then the migration. Everything
 * survives under the new names, and nothing of the team becomes the users' or the other way round.
 */

const MIGRATION = '0011_users_team_and_users_renamed'
const migrations = fileURLToPath(new URL('./migrations', import.meta.url))

const TEAM = { admin: '11111111-1111-4111-8111-111111111111', editor: '22222222-2222-4222-8222-222222222222' }
const USERS = { ann: '33333333-3333-4333-8333-333333333333', bob: '44444444-4444-4444-8444-444444444444' }

/** A copy of the migrations folder without 0011 and those after it (they expect its names): the database as it was before. */
function migrationsBefore(): string {
  const folder = mkdtempSync(join(tmpdir(), 'shade-migrations-'))
  cpSync(migrations, folder, { recursive: true })
  const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number, tag: string }[] }
  const from = journal.entries.find(entry => entry.tag === MIGRATION)!.idx
  for (const entry of journal.entries.filter(entry => entry.idx >= from)) {
    unlinkSync(join(folder, `${entry.tag}.sql`))
    unlinkSync(join(folder, 'meta', `${String(entry.idx).padStart(4, '0')}_snapshot.json`))
  }
  journal.entries = journal.entries.filter(entry => entry.idx < from)
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify(journal))
  return folder
}

describe.skipIf(!TEST_DATABASE_URL)('the team and users rename (migration 0011)', () => {
  const name = `shade_test_${randomBytes(6).toString('hex')}`
  let db: Database
  let folder: string

  const url = () => {
    const url = new URL(TEST_DATABASE_URL!)
    url.pathname = `/${name}`
    return url.toString()
  }
  const query = <T extends Record<string, unknown>>(text: string) => db.$client.unsafe(text) as unknown as Promise<T[]>

  beforeAll(async () => {
    const admin = postgres(TEST_DATABASE_URL!, { max: 1, onnotice: () => {} })
    try {
      await admin.unsafe(`CREATE DATABASE ${name}`)
    } finally {
      await admin.end()
    }
    db = createDb(url(), { max: 2 })
    folder = migrationsBefore()
    await runMigrations(db, folder)

    // The rows as SHADE wrote them before the rename.
    await query(`insert into custom_roles (key, name, actions) values
      ('blog', 'Blog', '["collections.posts.read", "users.read", "users.manage", "visitors.groups", "visitors.confirm", "media.read"]'),
      ('empty', 'Empty', '[]')`)
    await query(`insert into users (id, email, name, role, custom_role) values
      ('${TEAM.admin}', 'admin@example.test', 'Ada Admin', 'admin', null),
      ('${TEAM.editor}', 'editor@example.test', 'Eddy Editor', 'editor', 'blog')`)
    await query(`insert into auth_sessions (token, user_id, expires_at) values ('team-token', '${TEAM.editor}', now() + interval '1 day')`)
    await query(`insert into visitors (id, email, name, email_verified) values
      ('${USERS.ann}', 'ann@example.test', 'Ann', true),
      ('${USERS.bob}', 'bob@example.test', 'Bob', true)`)
    await query(`insert into visitor_sessions (token, visitor_id, expires_at) values ('user-token', '${USERS.ann}', now() + interval '1 day')`)
    await query(`insert into visitor_accounts (account_id, provider_id, visitor_id, password) values ('${USERS.ann}', 'credential', '${USERS.ann}', 'hash')`)
    await query(`insert into visitor_memberships (visitor_id, group_name, scope, scope_table, given_by_user, given_by_visitor) values
      ('${USERS.ann}', 'shop:manager', null, null, '${TEAM.admin}', null),
      ('${USERS.bob}', 'shop:staff', 'place-1', 'places', null, '${USERS.ann}')`)
    await query(`insert into audit_log (actor_id, action, target_type, target_id, summary, meta, via) values
      ('${TEAM.admin}', 'users.login', 'user', '${TEAM.admin}', 'Signed in', null, 'admin'),
      ('${TEAM.admin}', 'users.manage', 'user', '${TEAM.editor}', 'Changed a user', '{"changes": {"role": {"from": "ai", "to": "editor"}}}', 'admin'),
      (null, 'visitors.confirm', 'visitor', '${USERS.ann}', 'A visitor confirmed their address', null, 'api'),
      ('${TEAM.admin}', 'visitors.groups', 'visitor', '${USERS.ann}', 'Gave the visitor group shop:manager', '{"change": "give", "group": "shop:manager", "scope": null, "assigns": true, "by": {"user": "${TEAM.admin}"}}', 'admin'),
      (null, 'visitors.groups', 'visitor', '${USERS.bob}', 'Gave the visitor group shop:staff', '{"change": "give", "group": "shop:staff", "scope": "place-1", "assigns": false, "by": {"visitor": "${USERS.ann}"}}', 'api'),
      ('${TEAM.admin}', 'plugins.uninstall', 'plugin', 'shop', 'Uninstalled the shop plugin', '{"rows": 3, "visitorGroupMemberships": 2, "kvKeys": 0}', 'admin'),
      ('${TEAM.admin}', 'settings.update', 'service', 'visitor-accounts', 'Switched visitor accounts on', null, 'admin')`)
    await query(`insert into permission_refusals (actor_id, hour, count, last_action) values ('${TEAM.editor}', date_trunc('hour', now()), 3, 'users.manage')`)
    await query(`insert into security_alerts (rule, items) values ('visitor-groups', '["Gave the visitor group shop:manager"]'), ('admins', '["A new admin"]')`)
    await query(`insert into service_settings (name, settings) values
      ('visitor-accounts', '{"enabled": true}'),
      ('alerts', '{"rules": {"visitor-groups": false, "admins": true}}'),
      ('retention', '{"days": {"expired-visitor-sessions": 3, "expired-sessions": 2}}')`)

    // The migration, as drizzle runs it.
    const sql = readFileSync(join(migrations, `${MIGRATION}.sql`), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint')) await query(statement)
  })

  afterAll(async () => {
    await db?.$client.end()
    rmSync(folder, { recursive: true, force: true })
    const admin = postgres(TEST_DATABASE_URL!, { max: 1, onnotice: () => {} })
    try {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    } finally {
      await admin.end()
    }
  })

  it('keeps the team in team_members and the users in users, with their sessions and sign-in records', async () => {
    expect(await query(`select id, email, role, custom_role from team_members order by email`)).toEqual([
      { id: TEAM.admin, email: 'admin@example.test', role: 'admin', custom_role: null },
      { id: TEAM.editor, email: 'editor@example.test', role: 'editor', custom_role: 'blog' }
    ])
    expect(await query(`select id, email from users order by email`)).toEqual([
      { id: USERS.ann, email: 'ann@example.test' },
      { id: USERS.bob, email: 'bob@example.test' }
    ])
    expect(await query(`select token, user_id from auth_sessions`)).toEqual([{ token: 'team-token', user_id: TEAM.editor }])
    expect(await query(`select token, user_id from user_sessions`)).toEqual([{ token: 'user-token', user_id: USERS.ann }])
    expect(await query(`select user_id, provider_id from user_accounts`)).toEqual([{ user_id: USERS.ann, provider_id: 'credential' }])
    for (const old of ['visitors', 'visitor_sessions', 'visitor_accounts', 'visitor_verifications', 'visitor_memberships']) {
      expect((await query<{ found: string | null }>(`select to_regclass('${old}')::text as found`))[0]!.found).toBeNull()
    }
  })

  it('renames the actions in custom roles once each: the team\'s to team.*, then the users\' to users.*, nothing crossing', async () => {
    expect(await query(`select key, actions from custom_roles order by key`)).toEqual([
      { key: 'blog', actions: ['collections.posts.read', 'team.read', 'team.manage', 'users.roles', 'users.confirm', 'media.read'] },
      { key: 'empty', actions: [] }
    ])
    expect(await query(`select last_action from permission_refusals`)).toEqual([{ last_action: 'team.manage' }])
  })

  it('keeps the memberships with who gave them: a team member, or a user', async () => {
    expect(await query(`select user_id, role, scope, scope_table, given_by_team_member, given_by_user from user_memberships order by role`)).toEqual([
      { user_id: USERS.ann, role: 'shop:manager', scope: null, scope_table: null, given_by_team_member: TEAM.admin, given_by_user: null },
      { user_id: USERS.bob, role: 'shop:staff', scope: 'place-1', scope_table: 'places', given_by_team_member: null, given_by_user: USERS.ann }
    ])
    // The foreign keys point where they should: a team member's id is no user, and a user's id no team member.
    await expect(query(`insert into user_memberships (user_id, role, given_by_team_member) values ('${TEAM.admin}', 'shop:staff', null)`)).rejects.toThrow(/foreign key/)
    await expect(query(`insert into user_memberships (user_id, role, given_by_user) values ('${USERS.bob}', 'shop:other', '${TEAM.admin}')`)).rejects.toThrow(/foreign key/)
    await expect(query(`insert into user_memberships (user_id, role, given_by_team_member) values ('${USERS.bob}', 'shop:other', '${USERS.ann}')`)).rejects.toThrow(/foreign key/)
    await expect(query(`insert into auth_sessions (token, user_id, expires_at) values ('stray', '${USERS.ann}', now())`)).rejects.toThrow(/foreign key/)
    // A user giving up their account takes their memberships along; the one they gave stays, without them.
    await query(`delete from users where id = '${USERS.ann}'`)
    expect(await query(`select user_id, given_by_user from user_memberships`)).toEqual([{ user_id: USERS.bob, given_by_user: null }])
  })

  it('renames the audit log\'s actions, targets and the meta of roles given, so the alert rules and the audit screen read them', async () => {
    expect(await query(`select action, target_type, target_id, meta from audit_log order by created_at, action`)).toEqual(expect.arrayContaining([
      { action: 'team.login', target_type: 'team-member', target_id: TEAM.admin, meta: null },
      { action: 'team.manage', target_type: 'team-member', target_id: TEAM.editor, meta: { changes: { role: { from: 'ai', to: 'editor' } } } },
      { action: 'users.confirm', target_type: 'user', target_id: USERS.ann, meta: null },
      { action: 'users.roles', target_type: 'user', target_id: USERS.ann, meta: { change: 'give', role: 'shop:manager', scope: null, canGive: true, by: { teamMember: TEAM.admin } } },
      { action: 'users.roles', target_type: 'user', target_id: USERS.bob, meta: { change: 'give', role: 'shop:staff', scope: 'place-1', canGive: false, by: { user: USERS.ann } } },
      { action: 'plugins.uninstall', target_type: 'plugin', target_id: 'shop', meta: { rows: 3, userRoleMemberships: 2, kvKeys: 0 } },
      { action: 'settings.update', target_type: 'service', target_id: 'visitor-accounts', meta: null }
    ]))
    expect(await query(`select count(*)::int as left from audit_log where action like 'visitors.%' or target_type = 'visitor'`)).toEqual([{ left: 0 }])
  })

  it('moves the user accounts\' switch, the alert rule and the sessions\' retention to their new names', async () => {
    expect(await query(`select name, settings from service_settings order by name`)).toEqual([
      { name: 'alerts', settings: { rules: { 'user-roles': false, 'admins': true } } },
      { name: 'retention', settings: { days: { 'expired-user-sessions': 3, 'expired-sessions': 2 } } },
      { name: 'user-accounts', settings: { enabled: true } }
    ])
    expect(await query(`select rule from security_alerts order by rule`)).toEqual([{ rule: 'admins' }, { rule: 'user-roles' }])
  })

  it('leaves the tables, keys and indexes the schema names (meta/0011_snapshot.json)', async () => {
    const snapshot = JSON.parse(readFileSync(join(migrations, 'meta', '0011_snapshot.json'), 'utf8')) as {
      tables: Record<string, { name: string, columns: Record<string, unknown>, indexes: Record<string, unknown>, foreignKeys: Record<string, unknown>, uniqueConstraints: Record<string, unknown>, checkConstraints: Record<string, unknown> }>
    }
    const constraints = new Set((await query<{ name: string }>(`select conname as name from pg_constraint join pg_namespace on pg_namespace.oid = connamespace where nspname = 'public'`)).map(row => row.name))
    const indexes = new Set((await query<{ name: string }>(`select indexname as name from pg_indexes where schemaname = 'public'`)).map(row => row.name))
    const columns = new Set((await query<{ name: string }>(`select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'`)).map(row => row.name))
    const missing: string[] = []
    for (const table of Object.values(snapshot.tables)) {
      for (const column of Object.keys(table.columns)) if (!columns.has(`${table.name}.${column}`)) missing.push(`column ${table.name}.${column}`)
      for (const index of Object.keys(table.indexes)) if (!indexes.has(index)) missing.push(`index ${index}`)
      for (const key of [...Object.keys(table.foreignKeys), ...Object.keys(table.uniqueConstraints), ...Object.keys(table.checkConstraints)]) if (!constraints.has(key)) missing.push(`constraint ${key}`)
    }
    for (const table of ['team_members', 'users', 'user_sessions', 'user_accounts', 'user_verifications', 'user_memberships']) {
      if (!constraints.has(`${table}_pkey`)) missing.push(`primary key ${table}_pkey`)
    }
    expect(missing).toEqual([])
    // No old name is left, and every foreign key to `users` is one of the users' own tables'.
    expect([...constraints].filter(key => /visitor/.test(key) || (/_users_id_fk$/.test(key) && !/^(user_|users_)/.test(key)))).toEqual([])
  })
})
