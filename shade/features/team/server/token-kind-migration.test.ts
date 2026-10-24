import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../../../kernel/db/migration-testing'
import { TEST_DATABASE_URL } from '../../../kernel/db/testing'

/*
 * A token's scope becomes its kind (migration 0017, naming pull request 8, decisions 0004 point 18 and 0006 point 12):
 * a database migrated up to 0016, with tokens and their audit entries as they were written before, then the
 * migration. The tokens keep their kind, and the audit entries name it `kind`; other entries' `scope` stays.
 */

const ADMIN = '11111111-1111-4111-8111-111111111111'

describe.skipIf(!TEST_DATABASE_URL)('a token\'s scope renamed to its kind (migration 0017)', () => {
  let before: DatabaseBefore

  beforeAll(async () => {
    before = await databaseBefore('0017_team_api_token_kind_renamed')
    await before.query(`insert into team_members (id, email, name, role) values ('${ADMIN}', 'admin@example.test', 'Ada Admin', 'admin')`)
    await before.query(`insert into api_tokens (user_id, name, scope, token_hash, prefix) values
      ('${ADMIN}', 'Site build', 'build', 'hash-1', 'shd_aaaaaa'),
      ('${ADMIN}', 'CRM', 'data', 'hash-2', 'shd_bbbbbb')`)
    await before.query(`insert into audit_log (actor_id, action, target_type, target_id, summary, meta, via) values
      ('${ADMIN}', 'tokens.manage', 'api_token', 'a', 'Created build token Site build for admin@example.test', '{"userId": "${ADMIN}", "scope": "build", "prefix": "shd_aaaaaa", "expiresAt": null}', 'admin'),
      ('${ADMIN}', 'tokens.manage', 'api_token', 'b', 'Revoked token CRM', '{"userId": "${ADMIN}", "scope": "data", "prefix": "shd_bbbbbb"}', 'admin'),
      ('${ADMIN}', 'users.roles', 'user', 'c', 'Gave the user role shop:staff', '{"change": "give", "role": "shop:staff", "scope": "place-1"}', 'admin')`)
    await before.migrate()
  })

  afterAll(async () => {
    await before?.drop()
  })

  it('keeps every token\'s kind, under the new column and type', async () => {
    expect(await before.query(`select name, kind::text as kind from api_tokens order by name`)).toEqual([
      { name: 'CRM', kind: 'data' },
      { name: 'Site build', kind: 'build' }
    ])
    expect(await before.query(`select typname from pg_type where typtype = 'e' and typname like 'api_token_%' order by typname`)).toEqual([{ typname: 'api_token_kind' }])
  })

  it('names the kind `kind` in the tokens\' audit entries, and leaves other entries\' scope alone', async () => {
    expect((await before.query<{ meta: Record<string, unknown> }>(`select meta from audit_log order by target_id`)).map(row => row.meta)).toEqual([
      { userId: ADMIN, kind: 'build', prefix: 'shd_aaaaaa', expiresAt: null },
      { userId: ADMIN, kind: 'data', prefix: 'shd_bbbbbb' },
      { change: 'give', role: 'shop:staff', scope: 'place-1' }
    ])
  })
})
