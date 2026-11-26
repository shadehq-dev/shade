import { pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { capabilitiesBeyond, derivedCapabilities } from '../../../../kernel/plugins/capabilities/index.ts'
import { withRequirementsMet } from '../../../../kernel/plugins/requires.ts'
import { loadPlugins, setUntrustedPlugins, validatePlugin } from '../../../../exports/plugins-all.ts'
import { accountReference } from '../../../../plugin-sdk/server.ts'

/*
 * The manifest's `accounts` (decision 0009), checked when a plugin loads and when `shade-plugin build` packages
 * it: names, includes, scopes, can give, the abilities its routes need, and what a plugin that requires it may check.
 */

const locations = pgTable('shop_locations', { id: uuid('id').primaryKey(), name: text('name').notNull() })
const unusedDb = {} as never
// Profile tables (decision 0009 point 16): one row per account, and ones that are not.
const profiles = pgTable('shop_profiles', { id: uuid('id').primaryKey(), accountId: accountReference('account_id').notNull().unique(), street: text('street') })
const loose = pgTable('shop_loose', { id: uuid('id').primaryKey(), accountId: accountReference('account_id') })
const uniqueByConstraint = pgTable('shop_by_constraint', { accountId: accountReference('account_id').notNull() }, t => [unique('shop_by_constraint_user').on(t.accountId)])
const twoAccounts = pgTable('shop_two', { accountId: accountReference('account_id').notNull().primaryKey(), friendId: accountReference('friend_id') })

/** A plugin with roles; tests break one rule at a time. */
function shop(extra: Partial<ShadePlugin> = {}, name = 'shop'): ShadePlugin {
  return {
    name,
    version: '1.0.0',
    description: 'Test plugin',
    db: { tables: { locations }, migrationsFolder: 'migrations' },
    accounts: {
      roles: {
        customer: { can: ['bookings.own'] },
        staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' },
        manager: { includes: ['staff'], can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff'] }], scope: 'locations' }
      }
    },
    server: { routes: [{ method: 'GET', path: '/bookings', auth: { account: 'bookings.read' }, handler: async () => [] }] },
    ...extra
  }
}

const rolesWith = (roles: unknown) => shop({ accounts: { roles: roles as never } })

describe('account roles in the manifest (decision 0009)', () => {
  it('accepts layered roles with a scope on one of the plugin\'s own tables, and routes that need their abilities', () => {
    expect(() => validatePlugin(shop())).not.toThrow()
  })

  it('refuses includes of an unknown role, of itself, and includes in a cycle', () => {
    expect(() => validatePlugin(rolesWith({ staff: { includes: ['clerk'] } }))).toThrow('account role "staff" includes "clerk", which the plugin does not declare')
    expect(() => validatePlugin(rolesWith({ staff: { includes: ['staff'] } }))).toThrow('account role "staff" includes itself')
    expect(() => validatePlugin(rolesWith({ hen: { includes: ['egg'] }, egg: { includes: ['hen'] } }))).toThrow('account roles "hen" → "egg" → "hen" include each other in a cycle')
  })

  it('reads accounts.roles.give in can as the roles a role gives, and refuses canGive, its name until batch K2 (decision 0010)', () => {
    const roles = { customer: { can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' } }
    const giving = (manager: Record<string, unknown>) => rolesWith({ ...roles, manager: { includes: ['staff'], scope: 'locations', ...manager } })
    expect(() => validatePlugin(giving({ can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff'] }] }))).not.toThrow()
    expect(() => validatePlugin(giving({ can: ['staff.assign'], canGive: ['staff'] }))).toThrow('account role "manager": "canGive" is not one of default, can, includes, scope')
    expect(() => validatePlugin(giving({ can: [{ ability: 'accounts.roles.give', roles: ['manager'] }] }))).toThrow('account role "manager" can give itself')
    expect(() => validatePlugin(giving({ can: [{ ability: 'accounts.roles.give', roles: ['staff'] }, { ability: 'accounts.roles.give', roles: ['staff'] }] }))).toThrow('can holds accounts.roles.give once')
    expect(() => validatePlugin(giving({ can: [{ ability: 'accounts.roles.give', roles: ['staff'], scope: 'x' }] }))).toThrow('accounts.roles.give is { ability: \'accounts.roles.give\', roles: [...] }')
    expect(() => validatePlugin(giving({ can: [{ ability: 'accounts.roles.give' }] }))).toThrow('accounts.roles.give is { ability')
    expect(() => validatePlugin(giving({ can: [{ ability: 'other.thing', roles: ['staff'] }] }))).toThrow('account role "manager": can')
  })

  it('refuses accounts.roles.give of a role at the same level or above, of itself, or of an unknown one', () => {
    const roles = { staff: { can: ['bookings.read'] }, clerk: { can: ['bookings.read'] }, manager: { includes: ['staff'] } }
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'accounts.roles.give', roles: ['manager'] }] } }))).toThrow('account role "manager" can give itself')
    // A role beside it, not below it.
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'accounts.roles.give', roles: ['clerk'] }] } }))).toThrow('account role "manager" can give "clerk", which is not below it')
    // A role above it.
    expect(() => validatePlugin(rolesWith({ ...roles, staff: { can: [{ ability: 'accounts.roles.give', roles: ['manager'] }] } }))).toThrow('account role "staff" can give "manager", which is not below it')
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'accounts.roles.give', roles: ['owner'] }] } }))).toThrow('account role "manager" can give "owner", which the plugin does not declare')
  })

  it('refuses roles per different tables that include each other or give one ability, so inScope never reads one table\'s ids as another\'s', () => {
    const teams = pgTable('shop_teams', { id: uuid('id').primaryKey(), name: text('name').notNull() })
    const withTeams = (roles: unknown) => shop({ db: { tables: { locations, teams }, migrationsFolder: 'migrations' }, accounts: { roles: roles as never } })
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, lead: { scope: 'teams', includes: ['staff'] } })))
      .toThrow('account role "lead" is given per teams, so it cannot include "staff", which is given per locations')
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, auditor: { scope: 'teams', can: ['bookings.read'] } })))
      .toThrow('ability "bookings.read" is given by account roles per locations and per teams')
    // One table per ability is fine, and so is a role without a scope beside a scoped one: it never counts in inScope.
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, coach: { scope: 'teams', can: ['teams.read'] }, owner: { can: ['bookings.read'] } }))).not.toThrow()
  })

  it('refuses a scope that is not one of the plugin\'s own tables, and a scoped role giving one without that scope', () => {
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'teams' } }))).toThrow('account role "staff": scope "teams" is not one of the plugin\'s own tables (shop_teams in db.tables)')
    // Another plugin's table, or core's, is never a scope: only `<plugin>_<scope>` in its own db.tables.
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'accounts' } }))).toThrow('scope "accounts" is not one of the plugin\'s own tables')
    const noId = pgTable('shop_rooms', { key: text('key').primaryKey() })
    expect(() => validatePlugin(shop({ db: { tables: { locations, noId }, migrationsFolder: 'migrations' }, accounts: { roles: { staff: { scope: 'rooms' } } } }))).toThrow('the scope table shop_rooms has no "id" column')
    expect(() => validatePlugin(rolesWith({ staff: {}, manager: { includes: ['staff'], can: [{ ability: 'accounts.roles.give', roles: ['staff'] }], scope: 'locations' } })))
      .toThrow('account role "manager" is given per locations, so it can only give roles given per locations, not "staff"')
  })

  it('refuses a route needing an ability no role gives, and another plugin\'s ability unless it requires that plugin and a shared role gives it', async () => {
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { account: 'bookings.delete' }, handler: async () => null }] } })))
      .toThrow('route GET /x needs the ability "bookings.delete", which none of the plugin\'s account roles gives')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { account: 'Bookings Read' }, handler: async () => null }] } })))
      .toThrow('is not an ability')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { account: 'bookings.read', extra: true } as never, handler: async () => null }] } })))
      .toThrow('auth must be \'account\' or { account: \'<ability>\' }, nothing else')

    const reader = (requires: Record<string, string> | undefined, ability = 'shop:bookings.read') => ({ name: 'reader', version: '1.0.0', description: 'Test', ...(requires ? { requires } : {}), server: { routes: [{ method: 'GET', path: '/x', auth: { account: ability }, handler: async () => null }] } }) as ShadePlugin
    await expect(loadPlugins([shop({ shares: { accountRoles: ['staff'] } }), reader(undefined)], { db: unusedDb, migrate: false }))
      .rejects.toThrow('route GET /x needs "shop:bookings.read", an ability of the shop plugin, which it does not require')
    await expect(loadPlugins([shop(), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no account role the shop plugin shares gives (shares.accountRoles)')
    // `staff.give` is the manager's, and the manager is not shared.
    await expect(loadPlugins([shop({ shares: { accountRoles: ['staff'] } }), reader({ shop: '^1.0.0' }, 'shop:staff.assign')], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no account role the shop plugin shares gives')
    await expect(loadPlugins([shop({ shares: { accountRoles: ['staff'] } }), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false })).resolves.toBeDefined()
    // At the API's start, an update of shop that shares less leaves the reader out instead of stopping the instance.
    const met = withRequirementsMet([shop(), reader({ shop: '^1.0.0' })])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shop'])
    expect(met.leftOut[0]!.problem).toContain('which no account role the shop plugin shares gives')
  })

  it('refuses prototype names, unknown keys, malformed parts and oversized lists', () => {
    expect(() => validatePlugin(rolesWith({ constructor: { can: ['x'] } }))).toThrow('account role "constructor" must be a short name')
    expect(() => validatePlugin(rolesWith(JSON.parse('{ "__proto__": { "abilities": ["x"] } }')))).toThrow('account role "__proto__" must be a short name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['constructor'] } }))).toThrow('"constructor" is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['bookings.__proto__'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['toString'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['x'], admin: true } }))).toThrow('account role "staff": "admin" is not one of default, can, includes, scope')
    expect(() => validatePlugin(rolesWith({ staff: { can: 'bookings.read' } }))).toThrow('account role "staff": can must be a list')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['x', 'x'] } }))).toThrow('"x" is listed twice')
    expect(() => validatePlugin(rolesWith([{ can: ['x'] }]))).toThrow('accounts.roles must be { <role>: { can, includes, scope } }')
    expect(() => validatePlugin(rolesWith(new Map()))).toThrow('accounts.roles must be')
    expect(() => validatePlugin(rolesWith({ staff: { can: Array.from({ length: 101 }, (_, i) => `a${i}`) } }))).toThrow('has 101 names, more than 100')
    expect(() => validatePlugin(rolesWith(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`g${i}`, {}]))))).toThrow('accounts.roles has 51 roles, more than 50')
    expect(() => validatePlugin(rolesWith({ ['x'.repeat(61)]: {} }))).toThrow('must be a short name')
  })

  it.each([
    ['a role that is a string', { staff: 'bookings.read' }, 'account role "staff" must be { can, includes, scope }'],
    ['a role that is null', { staff: null }, 'account role "staff" must be { can, includes, scope }'],
    ['a role that is a list', { staff: [] }, 'account role "staff" must be { can, includes, scope }'],
    ['a scope that is not a string', { staff: { scope: 5 } }, 'account role "staff": scope must name one of the plugin\'s tables without its prefix ("locations" for shop_locations), or be \'organisation\''],
    ['a scope that is not a role name', { staff: { scope: 'Bad Scope' } }, 'account role "staff": scope must name one of the plugin\'s tables without its prefix']
  ])('refuses %s', (_label, roles, message) => {
    expect(() => validatePlugin(rolesWith(roles))).toThrow(message)
  })

  it('refuses shares.accountRoles naming a role the plugin does not own', () => {
    expect(() => validatePlugin(shop({ shares: { accountRoles: ['ghost'] } }))).toThrow('shares.accountRoles: "ghost" is not one of the plugin\'s own account roles')
  })

  it('refuses unknown keys of the part and a malformed one', () => {
    expect(() => validatePlugin(shop({ accounts: { roles: {}, members: true } as never }))).toThrow('accounts: "members" is not one of roles, profile')
    expect(() => validatePlugin(shop({ accounts: [] as never }))).toThrow('accounts must be { roles, profile }')
  })

  it('accepts a default role every account has, which others may include (decision 0010 point 20)', () => {
    expect(() => validatePlugin(rolesWith({ customer: { default: true, can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' } }))).not.toThrow()
    expect(() => validatePlugin(rolesWith({ customer: { default: false, can: ['bookings.own'] }, staff: { can: ['bookings.read'] } }))).not.toThrow()
    expect(() => validatePlugin(rolesWith({ customer: { default: 'yes', can: ['bookings.own'] } }))).toThrow('account role "customer": default is true, false or left out')
  })

  it('refuses a default role with a scope, giving roles, including a scoped or giving role, or given by another role', () => {
    expect(() => validatePlugin(rolesWith({ customer: { default: true, scope: 'locations' } }))).toThrow('account role "customer" is a default role, which every account has everywhere: it has no scope')
    expect(() => validatePlugin(rolesWith({ fan: {}, customer: { default: true, can: [{ ability: 'accounts.roles.give', roles: ['fan'] }], includes: ['fan'] } }))).toThrow('account role "customer" is a default role: its members give no roles, or every account could')
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'locations', can: ['bookings.read'] }, customer: { default: true, includes: ['staff'] } }))).toThrow('account role "customer" is a default role, so it cannot include "staff", which is given per locations')
    expect(() => validatePlugin(rolesWith({ fan: {}, boss: { includes: ['fan'], can: [{ ability: 'accounts.roles.give', roles: ['fan'] }] }, customer: { default: true, includes: ['boss'] } }))).toThrow('account role "customer" is a default role, so it cannot include "boss", whose members give roles')
    expect(() => validatePlugin(rolesWith({ customer: { default: true }, boss: { includes: ['customer'], can: [{ ability: 'accounts.roles.give', roles: ['customer'] }] } }))).toThrow('account role "boss" can give "customer", a default role every account has: nobody gives it')
  })

  it('reads the scope name organisation as core\'s own scope kind, given by an organisation\'s Membership (decision 0009 point 25)', () => {
    // A plugin table named after it is never the scope: the role is given per organisation, which core keeps.
    const organisation = pgTable('shop_organisation', { id: uuid('id').primaryKey() })
    expect(() => validatePlugin(shop({ db: { tables: { locations, organisation }, migrationsFolder: 'migrations' }, accounts: { roles: { buyer: { scope: 'organisation', can: ['orders.place', 'bookings.read'], givenByRank: 'manager' } } } }))).not.toThrow()
    expect(() => validatePlugin(rolesWith({ buyer: { scope: 'organisation', givenByRank: 'member' as never } }))).toThrow('account role "buyer": givenByRank is \'owner\' or \'manager\'')
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'locations', givenByRank: 'owner' } }))).toThrow('account role "staff": givenByRank is for a role given per organisation (scope: \'organisation\')')
    expect(() => validatePlugin(rolesWith({ buyer: { scope: 'organisation', can: ['orders.place'] }, staff: { scope: 'locations', can: ['orders.place'] } }))).toThrow('ability "orders.place" is given by account roles per locations and per organisation')
  })

  it('accepts a profile table: one of the plugin\'s tables, keyed to the account by a unique column (decision 0009 point 16)', () => {
    const withProfile = (table: unknown, profile: unknown) => shop({ db: { tables: { locations, extra: table as never }, migrationsFolder: 'migrations' }, accounts: { roles: shop().accounts!.roles, profile: profile as never } })
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'account_id' }))).not.toThrow()
    expect(() => validatePlugin(withProfile(uniqueByConstraint, { table: 'shop_by_constraint', column: 'account_id' }))).not.toThrow()
    // Core covers the profile table: no personal data source of the plugin's needs to list it.
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'account_id' }))).not.toThrow('refers to accounts')
  })

  it('refuses a profile that is no table of the plugin\'s, no column referring to the account, not one row per account, or a table referring to accounts twice', () => {
    const withProfile = (table: unknown, profile: unknown) => shop({ db: { tables: { locations, extra: table as never }, migrationsFolder: 'migrations' }, accounts: { roles: shop().accounts!.roles, profile: profile as never } })
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles' }))).toThrow('accounts.profile must be { table, column }')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'account_id', extra: 1 }))).toThrow('accounts.profile must be { table, column }')
    expect(() => validatePlugin(withProfile(profiles, { table: 'other_profiles', column: 'account_id' }))).toThrow('accounts.profile: "other_profiles" is not one of the plugin\'s own tables (db.tables)')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'owner' }))).toThrow('accounts.profile: the table shop_profiles has no column "owner"')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'id' }))).toThrow('accounts.profile: the column shop_profiles.id must refer to the account (accountReference)')
    expect(() => validatePlugin(withProfile(loose, { table: 'shop_loose', column: 'account_id' }))).toThrow('accounts.profile: the column shop_loose.account_id must be unique and not null (one row per account)')
    expect(() => validatePlugin(withProfile(twoAccounts, { table: 'shop_two', column: 'account_id' }))).toThrow('accounts.profile: the table shop_two refers to accounts through another column too')
  })

  it('is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)', () => {
    const uploaded = { name: 'up', version: '1.0.0', description: 'x', sandbox: { author: null, capabilities: [], hosts: [], installedAt: new Date().toISOString() } }
    expect(() => setUntrustedPlugins([{ ...uploaded, accounts: { roles: { fan: {} } } } as ShadePlugin])).toThrow('accounts needs the accounts capability, which needs a trusted plugin')
    expect(() => setUntrustedPlugins([{ ...uploaded, server: { routes: [{ method: 'GET', path: '/x', auth: { account: 'x' }, handler: async () => null }] } } as ShadePlugin])).toThrow('server: account and token routes need a trusted plugin: GET /x (account: x)')
  })

  it('lists the roles on the consent, one line per scope, ability and accounts.roles.give, so an update that widens them asks again', () => {
    const before = derivedCapabilities(shop())
    expect(before.accounts?.lines).toEqual([
      'role customer', 'role customer everywhere', 'role customer: bookings.own',
      'role manager', 'role manager can give staff', 'role manager per locations', 'role manager: bookings.manage', 'role manager: bookings.own', 'role manager: bookings.read', 'role manager: staff.assign',
      'role staff', 'role staff per locations', 'role staff: bookings.manage', 'role staff: bookings.own', 'role staff: bookings.read',
      'route GET /bookings (bookings.read)'
    ])
    const accounts = (lines: string[]) => ({ accounts: { need: 'required', params: {}, lines } })
    // A new ability of a lower role reaches every role above it.
    const widened = derivedCapabilities(shop({ accounts: { roles: { customer: { can: ['bookings.own', 'bookings.delete'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff'] }], scope: 'locations' } } } }))
    expect(capabilitiesBeyond(widened, before)).toEqual(accounts(['role customer: bookings.delete', 'role manager: bookings.delete', 'role staff: bookings.delete']))
    // Removing a scope makes a role apply everywhere: a new line, so the update asks again.
    const unscoped = derivedCapabilities(shop({ accounts: { roles: { customer: { can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'] }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff'] }] } } } }))
    expect(capabilitiesBeyond(unscoped, before)).toEqual(accounts(['role manager everywhere', 'role staff everywhere']))
    // Widening can give (here with the manager's scope removed), or sharing a role, is new too; taking an ability away is not.
    const giving = shop({ shares: { accountRoles: ['staff'] }, accounts: { roles: { customer: {}, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff', 'customer'] }] } } } })
    expect(() => validatePlugin(giving)).not.toThrow()
    expect(capabilitiesBeyond(derivedCapabilities(giving), before)).toEqual(accounts(['role manager can give customer', 'role manager everywhere', 'shared role staff']))
    // Making a role the default is new too: every account gets it.
    const defaulted = derivedCapabilities(shop({ accounts: { roles: { customer: { default: true, can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'accounts.roles.give', roles: ['staff'] }], scope: 'locations' } } } }))
    expect(capabilitiesBeyond(defaulted, before)).toEqual(accounts(['role customer for every account']))
  })
})
