import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { PgTable, pgTable, text } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { markSecret, secretColumnsIn } from '../../../kernel/db/columns.ts'
import { coreSecretColumns } from '../../../exports/installed-all.ts'
import * as tables from '../../../exports/tables-all.ts'

describe('markSecret', () => {
  it('marks columns by their names in the database, read back from the table', () => {
    const table = pgTable('probe_logins', { id: text('id'), apiKey: text('api_key'), note: text('note') })
    markSecret(table, ['apiKey'])
    expect(secretColumnsIn([table, 'not a table', { apiKey: 'neither' }])).toEqual([{ table: 'probe_logins', column: 'api_key' }])
    expect(secretColumnsIn([pgTable('probe_plain', { id: text('id') })])).toEqual([])
  })

  it('marks a table once', () => {
    const table = pgTable('probe_twice', { token: text('token') })
    markSecret(table, ['token'])
    expect(() => markSecret(table, ['token'])).toThrow(/marked already/)
  })
})

/*
 * Core's secret columns, as `schema --secrets` lists them: what signs someone in or opens something. A new column
 * named like a credential is either marked where its table is defined or added to NOT_SECRET with why, so the list
 * never goes stale by accident.
 */
const namedLikeASecret = (column: string) => !column.endsWith('_at')
  && (/token|secret|password|hash|sealed|verifier|backup_codes|hook_url|response_body/.test(column) || ['key', 'identifier', 'value'].includes(column))

/** Columns named like a credential that are not one, and why. */
const NOT_SECRET: Record<string, string> = {
  'api_token_requests.token_id': 'which token made a request, by id',
  'counters.value': 'a counter\'s count, not a stored value',
  'consent_configurations.hash': 'the hash of a published consent text',
  'email_objections.address_hash': 'a keyed hash of an address that objected, to match it, not a credential',
  'idempotency_keys.key': 'a client\'s key for a request; the response it holds is marked',
  'idempotency_keys.request_hash': 'the hash of a request body, to spot a different one under the same key',
  'module_approvals.hash': 'the hash of an approved package',
  'module_package_pending.hash': 'the hash of an uploaded package',
  'module_package_files.hash': 'a package file\'s SHA-256, a content address, never a credential',
  'module_revocations.value': 'the revoked hash or key fingerprint, never a credential (RS6b)',
  'programs.token_id': 'which token a program holds, by id',
  'module_kv.value': 'a module\'s stored value (its secrets are sealed in modules.secrets)',
  'notifications.key': 'a module\'s key for a notification',
  'personal_data_index.hash': 'a keyed hash of a personal value, to match it — never the value in clear (RS5g), not a credential',
  'module_files.key': 'a private file\'s name',
  'module_kv.key': 'a kv entry\'s name',
  'public_paths.key': 'a path\'s name',
  'queue_outbox.key': 'a job\'s de-duplication key',
  'row_security_applied.hash': 'the hash of what the row-security step last wrote, to skip it when it would write the same',
  'team_roles.key': 'a team role\'s name',
  'time_rules.key': 'a time rule\'s name'
}

describe('core\'s secret columns', () => {
  it('are those named like a credential, but the ones listed with why', () => {
    const marked = new Set(coreSecretColumns().map(({ table, column }) => `${table}.${column}`))
    const named = Object.values(tables)
      .filter(table => is(table, PgTable))
      .flatMap(table => Object.values(getTableColumns(table as PgTable)).map(column => `${getTableName(table as PgTable)}.${column.name}`))
      .filter(name => namedLikeASecret(name.split('.')[1]!))
    expect([...new Set(named)].filter(name => !marked.has(name) && !(name in NOT_SECRET)).sort()).toEqual([])
    expect([...marked].filter(name => name in NOT_SECRET)).toEqual([])
  })

  it('include the sign-in credentials of both sides and the sealed values', () => {
    const marked = coreSecretColumns().map(({ table, column }) => `${table}.${column}`)
    expect(marked).toEqual(expect.arrayContaining([
      'team_sessions.token', 'team_credentials.password', 'team_two_factors.secret', 'team_two_factors.backup_codes', 'api_tokens.token_hash',
      'account_sessions.token', 'account_credentials.password', 'modules.secrets', 'provider_settings.secrets', 'webhook_endpoints.secret_sealed',
      'frontends.build_hook_url'
    ]))
    expect(marked).not.toContain('team_members.email')
  })
})
