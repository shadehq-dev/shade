import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadDevModules, loadModules, validateModule, type ShadeModule } from '../../../../../exports/installed-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { toAccountId, type AccountId } from '../../../../../kernel/identity/ids.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { accountRolesFor, accountsHoldingRole, changeOrganisationRole, giveAccountRole, listAccountRoleGrants, organisationRoles } from '../../../../../modules/accounts/accounts/server/roles.ts'
import { deleteOrganisation, organisationKept, removeMember } from '../../../../../modules/accounts/accounts/server/organisations.ts'
import { findPersonalData } from '../../../../../features/privacy/server/privacy.ts'
import { id, organisationReference } from '../../../../../module-sdk/server.ts'
import { addDocument, listDocuments } from '../../../../testing/fixtures/modules/organisation-probe/server/documents.ts'
import { organisationProbeDocuments } from '../../../../testing/fixtures/modules/organisation-probe/server/documents.sql.ts'
import { insertAccounts } from '../../../../testing/accounts.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * Roles per organisation (decision 0009 points 25 to 27) on Postgres, with core's organisation-probe fixture, a client
 * portal: `client` reads its organisation's documents (given by owners and managers), `editor` also adds them (given
 * by owners). Leaving ends the roles; deleting the organisation takes its documents with it.
 */

const fixtures = fileURLToPath(new URL('../../../../testing/fixtures/modules', import.meta.url))

describe('roles per organisation (decision 0009)', () => {
  let test: TestDatabase

  beforeAll(async () => {
    test = await createTestDatabase()
    const [probe] = await loadDevModules([`${fixtures}/organisation-probe`])
    await loadModules([probe!.plugin], { db: test.db, owner: test.owner, migrate: true, modulesDir: fixtures })
  })
  afterAll(async () => {
    await test.drop()
  })
  beforeEach(async () => {
    for (const table of [tables.organisations, tables.accounts, tables.auditLog]) await test.owner.delete(table)
  })

  const ctx = (): ServiceContext => base({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' }, 'admin')
  /** What an account route hands the services: no actor, the signed-in account named apart. */
  const site = (): ServiceContext => base(null, 'api')
  /** The same, as the probe module's own code runs it: its statements under its row-level owner. */
  const probeSite = (): ServiceContext => asModule(site(), 'organisation-probe')
  const base = (actor: ServiceContext['actor'], via: ServiceContext['via']): ServiceContext => testContext(test.db, {
    actor,
    via
  })

  const account = async (email: string) => {
    const [row] = await insertAccounts(test.db, [{ email, name: email.split('@')[0]! }])
    return { id: toAccountId(row!.id)!, email: row!.email }
  }
  /** An organisation with these members, in this order. */
  async function organisation(name: string, members: [{ id: AccountId }, 'owner' | 'manager' | 'member'][]) {
    const [row] = await test.owner.insert(tables.organisations).values({ name }).returning()
    for (const [who, rank] of members) await test.owner.insert(tables.organisationMembers).values({ organisationId: row!.id, accountId: who.id, rank })
    return row!.id
  }
  /** What an account route of the probe hands its handler: the account with its roles, read now. */
  const asRoute = async (who: { id: AccountId, email: string }) => ({ id: who.id, email: who.email, name: '', roles: await accountRolesFor(test, who.id, 'organisation-probe') })

  it('lets an organisation\'s owners and managers give its roles, as far as their Membership reaches', async () => {
    const [owner, manager, member, outsider] = [await account('o@example.org'), await account('m@example.org'), await account('p@example.org'), await account('x@example.org')]
    const acme = await organisation('Acme', [[owner, 'owner'], [manager, 'manager'], [member, 'member']])

    expect((await organisationRoles(site(), owner.id, acme)).options.map(option => option.role)).toEqual(['organisation-probe:client', 'organisation-probe:editor'])
    expect((await organisationRoles(site(), manager.id, acme)).options.map(option => option.role)).toEqual(['organisation-probe:client'])
    await expect(organisationRoles(site(), member.id, acme)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(organisationRoles(site(), outsider.id, acme)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(organisationRoles(site(), null, acme)).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    await changeOrganisationRole(site(), manager.id, acme, { account: member.id, role: 'organisation-probe:client' })
    await expect(changeOrganisationRole(site(), manager.id, acme, { account: member.id, role: 'organisation-probe:editor' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(changeOrganisationRole(site(), owner.id, acme, { account: outsider.id, role: 'organisation-probe:client' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(changeOrganisationRole(site(), owner.id, acme, { account: owner.id, role: 'organisation-probe:editor' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await changeOrganisationRole(site(), owner.id, acme, { account: manager.id, role: 'organisation-probe:editor' })
    expect((await organisationRoles(site(), owner.id, acme)).members).toEqual(expect.arrayContaining([
      { accountId: member.id, roles: ['organisation-probe:client'] },
      { accountId: manager.id, roles: ['organisation-probe:editor'] }
    ]))
    const [entry] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'accounts.roles'))
    expect(entry).toMatchObject({ targetType: 'account' })

    // Whom the module tells: who holds its role in that organisation, confirmed, while a member.
    expect((await accountsHoldingRole({ db: test.db }, 'organisation-probe', 'client', acme)).items.map(one => one.email)).toEqual(['p@example.org'])
    expect((await accountsHoldingRole({ db: test.db }, 'organisation-probe', 'editor', acme)).items.map(one => one.email)).toEqual(['m@example.org'])
    await expect(accountsHoldingRole({ db: test.db }, 'organisation-probe', 'nobody', acme)).rejects.toMatchObject({ code: 'NOT_FOUND' })

    // The team gives them too, but only to a member of that organisation.
    await expect(giveAccountRole(ctx(), outsider.id, { role: 'organisation-probe:client', scope: acme })).rejects.toMatchObject({ code: 'VALIDATION' })
    await giveAccountRole(ctx(), owner.id, { role: 'organisation-probe:client', scope: acme })
    expect(await listAccountRoleGrants(ctx(), owner.id)).toMatchObject([{ role: 'organisation-probe:client', scope: acme, scopeLabel: 'Acme' }])
  })

  it('shows an account the rows of the organisations where its role gives the ability, and ends the roles when it leaves', async () => {
    const [owner, client] = [await account('o@example.org'), await account('c@example.org')]
    const acme = await organisation('Acme', [[owner, 'owner'], [client, 'member']])
    const other = await organisation('Other', [[owner, 'owner']])
    await test.owner.insert(organisationProbeDocuments).values([{ organisationId: acme, title: 'Acme invoice' }, { organisationId: other, title: 'Other invoice' }])
    await changeOrganisationRole(site(), owner.id, acme, { account: client.id, role: 'organisation-probe:client' })

    expect((await listDocuments(probeSite(), await asRoute(client))).map(document => document.title)).toEqual(['Acme invoice'])
    // A client reads, but does not write.
    await expect(addDocument(probeSite(), await asRoute(client), { organisation: acme, title: 'Mine' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await test.owner.select().from(organisationProbeDocuments).where(eq(organisationProbeDocuments.title, 'Mine'))).toEqual([])
    // A role given in one organisation is no role in another, even with a forged scope in hand.
    const forged = await asRoute(client)
    expect((await listDocuments(probeSite(), { ...forged, roles: forged.roles.map(role => ({ ...role, scope: other })) })).map(document => document.title)).toEqual([])

    // A person's export finds the documents of their organisations; their erasure leaves them, they are the organisation's.
    const found = await findPersonalData(ctx(), { email: 'c@example.org' })
    expect(found.kinds.find(kind => kind.key === 'organisation-probe.documents')).toMatchObject({ records: [{ title: 'Acme invoice' }], erasable: false })

    await removeMember(site(), { account: client.id }, acme, client.id)
    expect(await accountRolesFor(test, client.id, 'organisation-probe')).toEqual([])
    expect((await accountsHoldingRole({ db: test.db }, 'organisation-probe', 'client', acme)).items).toEqual([])
    expect(await listDocuments(probeSite(), await asRoute(client))).toEqual([])
  })

  it('deletes what an organisation owns with it, after saying what goes', async () => {
    const [owner, editor] = [await account('o@example.org'), await account('e@example.org')]
    const acme = await organisation('Acme', [[owner, 'owner'], [editor, 'member']])
    await changeOrganisationRole(site(), owner.id, acme, { account: editor.id, role: 'organisation-probe:editor' })
    await addDocument(probeSite(), await asRoute(editor), { organisation: acme, title: 'Contract' })
    expect((await organisationKept(site(), { account: owner.id }, acme)).kinds).toContainEqual({ key: 'organisation-probe.organisation_probe_documents', label: 'Documents (test)', count: 1 })

    await deleteOrganisation(site(), { account: owner.id }, acme)
    expect(await test.owner.select().from(organisationProbeDocuments)).toEqual([])
    expect(await test.owner.select().from(tables.accountRoles).where(sql`${tables.accountRoles.scopeTable} = 'organisation'`)).toEqual([])
  })

  it('refuses a module whose organisation\'s rows no personal data source lists', () => {
    const files = pgTable('files_kept', { id: id(), organisationId: organisationReference('organisation_id').notNull(), name: text('name').notNull() })
    const files2 = pgTable('files_orders', { id: id(), organisationId: organisationReference('organisation_id', { keep: true }), name: text('name').notNull() })
    const plugin: ShadeModule = { name: 'files', version: '1.0.0', description: 'Test only', capabilities: { personalData: {} }, db: { tables: { files, files2 }, migrationsFolder: 'migrations' } }
    // The kept orders' column becomes null when the organisation goes: they need no source of their own for it.
    expect(() => validateModule(plugin)).toThrow('table "files_kept" refers to organisations: list it in the tables of a personal data source')
    expect(() => validateModule(plugin)).not.toThrow('files_orders')
  })
})
