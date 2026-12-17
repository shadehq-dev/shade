import type { PgTable } from 'drizzle-orm/pg-core'
import { defineEntity, registerEntityExport, validateEntities, type EntityExportAccess, type EntityField } from '../../../../kernel/entities/index.ts'
import { entityTableAccess } from '../../../../kernel/entities/table-access.ts'
import { accountRoles, accounts } from './accounts.sql.ts'
import { organisationMembers, organisations } from './organisations.sql.ts'
import { own } from './data.ts'

/*
 * The accounts' entities, registered for the instance's export (RS5d): each is written from its declaration, one file
 * each (`entities/accounts/<entity>.ndjson`), so the always-on export never imports this switchable module — the
 * entities register themselves here, and `ALWAYS_NEEDS_SWITCHED`'s `export → accounts` is gone. The organisations were
 * missing from the export altogether (the audit's gap); they are entities here like the accounts.
 *
 * The tables are the existing hand-written ones; the declarations describe them for the export (their fields in
 * declaration order, references by id, personal fields marked in the manifest). Loaded with every manifest part
 * (exports/manifest-parts.ts), like account-table.ts.
 */

/** The accounts: a person's own account on the site. Personal: the address and the name. */
export const accountsEntity = defineEntity({
  name: 'accounts',
  module: 'accounts',
  label: { singular: 'Account', plural: 'Accounts' },
  behaviour: 'record',
  personal: true,
  fields: [
    { kind: 'email', name: 'email', label: 'Email address', personal: 'address' },
    { kind: 'text', name: 'name', label: 'Name', personal: 'name' }
  ] as unknown as EntityField[]
})

/** The account roles a module gave an account, with the scope's table and row: `<module>:<role>`. */
export const accountRolesEntity = defineEntity({
  name: 'account-roles',
  module: 'accounts',
  label: { singular: 'Account role', plural: 'Account roles' },
  behaviour: 'record',
  personal: true,
  fields: [
    { kind: 'text', name: 'account', label: 'Account', refersTo: 'accounts' },
    { kind: 'text', name: 'role', label: 'Role' },
    { kind: 'text', name: 'scopeTable', label: 'Scope table' },
    { kind: 'text', name: 'scope', label: 'Scope' }
  ] as unknown as EntityField[]
})

/** An organisation: accounts bundled together (decision 0009). Missing from the export before RS5d. */
export const organisationsEntity = defineEntity({
  name: 'organisations',
  module: 'accounts',
  label: { singular: 'Organisation', plural: 'Organisations' },
  behaviour: 'record',
  personal: true,
  fields: [
    { kind: 'text', name: 'name', label: 'Name' }
  ] as unknown as EntityField[]
})

/** Who belongs to an organisation, and their place in it: `owner`, `manager` or `member`. */
export const organisationMembersEntity = defineEntity({
  name: 'organisation-members',
  module: 'accounts',
  label: { singular: 'Organisation member', plural: 'Organisation members' },
  behaviour: 'record',
  personal: true,
  fields: [
    { kind: 'text', name: 'organisation', label: 'Organisation', refersTo: 'organisations' },
    { kind: 'text', name: 'account', label: 'Account', refersTo: 'accounts' },
    { kind: 'select', name: 'rank', label: 'Rank', options: [{ label: 'Owner', value: 'owner' }, { label: 'Manager', value: 'manager' }, { label: 'Member', value: 'member' }] }
  ] as unknown as EntityField[]
})

validateEntities([accountsEntity, accountRolesEntity, organisationsEntity, organisationMembersEntity])

/** The export's access to one of the module's tables, run as the accounts module through its own `own(...)`. */
const accessOf = (table: PgTable): EntityExportAccess => {
  const access = entityTableAccess(table)
  return { rows: own(access.rows), insert: own(access.insert) }
}

registerEntityExport(accountsEntity, accounts, accessOf(accounts))
registerEntityExport(accountRolesEntity, accountRoles, accessOf(accountRoles))
registerEntityExport(organisationsEntity, organisations, accessOf(organisations))
registerEntityExport(organisationMembersEntity, organisationMembers, accessOf(organisationMembers))
