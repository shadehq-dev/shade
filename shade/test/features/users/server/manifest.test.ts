import { pgTable, text, unique, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { capabilitiesBeyond, derivedCapabilities } from '../../../../kernel/plugins/capabilities/index.ts'
import { withRequirementsMet } from '../../../../kernel/plugins/requires.ts'
import { loadPlugins, setUntrustedPlugins, validatePlugin } from '../../../../exports/plugins.ts'
import { userReference } from '../../../../plugin-sdk/server.ts'

/*
 * The manifest's `users` (decision 0011), checked when a plugin loads and when `shade-plugin build` packages
 * it: names, includes, scopes, can give, the abilities its routes need, and what a plugin that requires it may check.
 */

const locations = pgTable('shop_locations', { id: uuid('id').primaryKey(), name: text('name').notNull() })
const unusedDb = {} as never
// Profile tables (decision 0011 point 6): one row per account, and ones that are not.
const profiles = pgTable('shop_profiles', { id: uuid('id').primaryKey(), userId: userReference('user_id').notNull().unique(), street: text('street') })
const loose = pgTable('shop_loose', { id: uuid('id').primaryKey(), userId: userReference('user_id') })
const uniqueByConstraint = pgTable('shop_by_constraint', { userId: userReference('user_id').notNull() }, t => [unique('shop_by_constraint_user').on(t.userId)])
const twoAccounts = pgTable('shop_two', { userId: userReference('user_id').notNull().primaryKey(), friendId: userReference('friend_id') })

/** A plugin with roles; tests break one rule at a time. */
function shop(extra: Partial<ShadePlugin> = {}, name = 'shop'): ShadePlugin {
  return {
    name,
    version: '1.0.0',
    description: 'Test plugin',
    db: { tables: { locations }, migrationsFolder: 'migrations' },
    users: {
      roles: {
        customer: { can: ['bookings.own'] },
        staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' },
        manager: { includes: ['staff'], can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff'] }], scope: 'locations' }
      }
    },
    server: { routes: [{ method: 'GET', path: '/bookings', auth: { user: 'bookings.read' }, handler: async () => [] }] },
    ...extra
  }
}

const rolesWith = (roles: unknown) => shop({ users: { roles: roles as never } })

describe('user roles in the manifest (decision 0011)', () => {
  it('accepts layered roles with a scope on one of the plugin\'s own tables, and routes that need their abilities', () => {
    expect(() => validatePlugin(shop())).not.toThrow()
  })

  it('refuses includes of an unknown role, of itself, and includes in a cycle', () => {
    expect(() => validatePlugin(rolesWith({ staff: { includes: ['clerk'] } }))).toThrow('user role "staff" includes "clerk", which the plugin does not declare')
    expect(() => validatePlugin(rolesWith({ staff: { includes: ['staff'] } }))).toThrow('user role "staff" includes itself')
    expect(() => validatePlugin(rolesWith({ hen: { includes: ['egg'] }, egg: { includes: ['hen'] } }))).toThrow('user roles "hen" → "egg" → "hen" include each other in a cycle')
  })

  it('reads users.roles.give in can as the roles a role gives, and refuses canGive, its name until batch K2 (decision 0050)', () => {
    const roles = { customer: { can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' } }
    const giving = (manager: Record<string, unknown>) => rolesWith({ ...roles, manager: { includes: ['staff'], scope: 'locations', ...manager } })
    expect(() => validatePlugin(giving({ can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff'] }] }))).not.toThrow()
    expect(() => validatePlugin(giving({ can: ['staff.assign'], canGive: ['staff'] }))).toThrow('user role "manager": "canGive" is not one of default, can, includes, scope')
    expect(() => validatePlugin(giving({ can: [{ ability: 'users.roles.give', roles: ['manager'] }] }))).toThrow('user role "manager" can give itself')
    expect(() => validatePlugin(giving({ can: [{ ability: 'users.roles.give', roles: ['staff'] }, { ability: 'users.roles.give', roles: ['staff'] }] }))).toThrow('can holds users.roles.give once')
    expect(() => validatePlugin(giving({ can: [{ ability: 'users.roles.give', roles: ['staff'], scope: 'x' }] }))).toThrow('users.roles.give is { ability: \'users.roles.give\', roles: [...] }')
    expect(() => validatePlugin(giving({ can: [{ ability: 'users.roles.give' }] }))).toThrow('users.roles.give is { ability')
    expect(() => validatePlugin(giving({ can: [{ ability: 'other.thing', roles: ['staff'] }] }))).toThrow('user role "manager": can')
  })

  it('refuses users.roles.give of a role at the same level or above, of itself, or of an unknown one', () => {
    const roles = { staff: { can: ['bookings.read'] }, clerk: { can: ['bookings.read'] }, manager: { includes: ['staff'] } }
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'users.roles.give', roles: ['manager'] }] } }))).toThrow('user role "manager" can give itself')
    // A role beside it, not below it.
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'users.roles.give', roles: ['clerk'] }] } }))).toThrow('user role "manager" can give "clerk", which is not below it')
    // A role above it.
    expect(() => validatePlugin(rolesWith({ ...roles, staff: { can: [{ ability: 'users.roles.give', roles: ['manager'] }] } }))).toThrow('user role "staff" can give "manager", which is not below it')
    expect(() => validatePlugin(rolesWith({ ...roles, manager: { includes: ['staff'], can: [{ ability: 'users.roles.give', roles: ['owner'] }] } }))).toThrow('user role "manager" can give "owner", which the plugin does not declare')
  })

  it('refuses roles per different tables that include each other or give one ability, so inScope never reads one table\'s ids as another\'s', () => {
    const teams = pgTable('shop_teams', { id: uuid('id').primaryKey(), name: text('name').notNull() })
    const withTeams = (roles: unknown) => shop({ db: { tables: { locations, teams }, migrationsFolder: 'migrations' }, users: { roles: roles as never } })
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, lead: { scope: 'teams', includes: ['staff'] } })))
      .toThrow('user role "lead" is given per teams, so it cannot include "staff", which is given per locations')
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, auditor: { scope: 'teams', can: ['bookings.read'] } })))
      .toThrow('ability "bookings.read" is given by user roles per locations and per teams')
    // One table per ability is fine, and so is a role without a scope beside a scoped one: it never counts in inScope.
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', can: ['bookings.read'] }, coach: { scope: 'teams', can: ['teams.read'] }, owner: { can: ['bookings.read'] } }))).not.toThrow()
  })

  it('refuses a scope that is not one of the plugin\'s own tables, and a scoped role giving one without that scope', () => {
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'teams' } }))).toThrow('user role "staff": scope "teams" is not one of the plugin\'s own tables (shop_teams in db.tables)')
    // Another plugin's table, or core's, is never a scope: only `<plugin>_<scope>` in its own db.tables.
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'users' } }))).toThrow('scope "users" is not one of the plugin\'s own tables')
    const noId = pgTable('shop_rooms', { key: text('key').primaryKey() })
    expect(() => validatePlugin(shop({ db: { tables: { locations, noId }, migrationsFolder: 'migrations' }, users: { roles: { staff: { scope: 'rooms' } } } }))).toThrow('the scope table shop_rooms has no "id" column')
    expect(() => validatePlugin(rolesWith({ staff: {}, manager: { includes: ['staff'], can: [{ ability: 'users.roles.give', roles: ['staff'] }], scope: 'locations' } })))
      .toThrow('user role "manager" is given per locations, so it can only give roles given per locations, not "staff"')
  })

  it('refuses a route needing an ability no role gives, and another plugin\'s ability unless it requires that plugin and a shared role gives it', async () => {
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { user: 'bookings.delete' }, handler: async () => null }] } })))
      .toThrow('route GET /x needs the ability "bookings.delete", which none of the plugin\'s user roles gives')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { user: 'Bookings Read' }, handler: async () => null }] } })))
      .toThrow('is not an ability')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { user: 'bookings.read', extra: true } as never, handler: async () => null }] } })))
      .toThrow('auth must be \'user\' or { user: \'<ability>\' }, nothing else')

    const reader = (requires: Record<string, string> | undefined, ability = 'shop:bookings.read') => ({ name: 'reader', version: '1.0.0', description: 'Test', ...(requires ? { requires } : {}), server: { routes: [{ method: 'GET', path: '/x', auth: { user: ability }, handler: async () => null }] } }) as ShadePlugin
    await expect(loadPlugins([shop({ shares: { userRoles: ['staff'] } }), reader(undefined)], { db: unusedDb, migrate: false }))
      .rejects.toThrow('route GET /x needs "shop:bookings.read", an ability of the shop plugin, which it does not require')
    await expect(loadPlugins([shop(), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no user role the shop plugin shares gives (shares.userRoles)')
    // `staff.give` is the manager's, and the manager is not shared.
    await expect(loadPlugins([shop({ shares: { userRoles: ['staff'] } }), reader({ shop: '^1.0.0' }, 'shop:staff.assign')], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no user role the shop plugin shares gives')
    await expect(loadPlugins([shop({ shares: { userRoles: ['staff'] } }), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false })).resolves.toBeDefined()
    // At the API's start, an update of shop that shares less leaves the reader out instead of stopping the instance.
    const met = withRequirementsMet([shop(), reader({ shop: '^1.0.0' })])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shop'])
    expect(met.leftOut[0]!.problem).toContain('which no user role the shop plugin shares gives')
  })

  it('refuses prototype names, unknown keys, malformed parts and oversized lists', () => {
    expect(() => validatePlugin(rolesWith({ constructor: { can: ['x'] } }))).toThrow('user role "constructor" must be a short name')
    expect(() => validatePlugin(rolesWith(JSON.parse('{ "__proto__": { "abilities": ["x"] } }')))).toThrow('user role "__proto__" must be a short name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['constructor'] } }))).toThrow('"constructor" is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['bookings.__proto__'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['toString'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['x'], admin: true } }))).toThrow('user role "staff": "admin" is not one of default, can, includes, scope')
    expect(() => validatePlugin(rolesWith({ staff: { can: 'bookings.read' } }))).toThrow('user role "staff": can must be a list')
    expect(() => validatePlugin(rolesWith({ staff: { can: ['x', 'x'] } }))).toThrow('"x" is listed twice')
    expect(() => validatePlugin(rolesWith([{ can: ['x'] }]))).toThrow('users.roles must be { <role>: { can, includes, scope } }')
    expect(() => validatePlugin(rolesWith(new Map()))).toThrow('users.roles must be')
    expect(() => validatePlugin(rolesWith({ staff: { can: Array.from({ length: 101 }, (_, i) => `a${i}`) } }))).toThrow('has 101 names, more than 100')
    expect(() => validatePlugin(rolesWith(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`g${i}`, {}]))))).toThrow('users.roles has 51 roles, more than 50')
    expect(() => validatePlugin(rolesWith({ ['x'.repeat(61)]: {} }))).toThrow('must be a short name')
  })

  it('refuses unknown keys of the part and a malformed one', () => {
    expect(() => validatePlugin(shop({ users: { roles: {}, members: true } as never }))).toThrow('users: "members" is not one of roles, profile')
    expect(() => validatePlugin(shop({ users: [] as never }))).toThrow('users must be { roles, profile }')
  })

  it('accepts a default role every account has, which others may include (decision 0011 point 11)', () => {
    expect(() => validatePlugin(rolesWith({ customer: { default: true, can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' } }))).not.toThrow()
    expect(() => validatePlugin(rolesWith({ customer: { default: false, can: ['bookings.own'] }, staff: { can: ['bookings.read'] } }))).not.toThrow()
    expect(() => validatePlugin(rolesWith({ customer: { default: 'yes', can: ['bookings.own'] } }))).toThrow('user role "customer": default is true, false or left out')
  })

  it('refuses a default role with a scope, giving roles, including a scoped or giving role, or given by another role', () => {
    expect(() => validatePlugin(rolesWith({ customer: { default: true, scope: 'locations' } }))).toThrow('user role "customer" is a default role, which every account has everywhere: it has no scope')
    expect(() => validatePlugin(rolesWith({ fan: {}, customer: { default: true, can: [{ ability: 'users.roles.give', roles: ['fan'] }], includes: ['fan'] } }))).toThrow('user role "customer" is a default role: its members give no roles, or every account could')
    expect(() => validatePlugin(rolesWith({ staff: { scope: 'locations', can: ['bookings.read'] }, customer: { default: true, includes: ['staff'] } }))).toThrow('user role "customer" is a default role, so it cannot include "staff", which is given per locations')
    expect(() => validatePlugin(rolesWith({ fan: {}, boss: { includes: ['fan'], can: [{ ability: 'users.roles.give', roles: ['fan'] }] }, customer: { default: true, includes: ['boss'] } }))).toThrow('user role "customer" is a default role, so it cannot include "boss", whose members give roles')
    expect(() => validatePlugin(rolesWith({ customer: { default: true }, boss: { includes: ['customer'], can: [{ ability: 'users.roles.give', roles: ['customer'] }] } }))).toThrow('user role "boss" can give "customer", a default role every account has: nobody gives it')
  })

  it('keeps the scope name organisation for core\'s own scope kind (decision 0054 point 5)', () => {
    const organisation = pgTable('shop_organisation', { id: uuid('id').primaryKey() })
    expect(() => validatePlugin(shop({ db: { tables: { locations, organisation }, migrationsFolder: 'migrations' }, users: { roles: { buyer: { scope: 'organisation' } } } }))).toThrow('user role "buyer": scope "organisation" is core\'s own scope kind (decision 0054)')
  })

  it('accepts a profile table: one of the plugin\'s tables, keyed to the account by a unique column (decision 0011 point 6)', () => {
    const withProfile = (table: unknown, profile: unknown) => shop({ db: { tables: { locations, extra: table as never }, migrationsFolder: 'migrations' }, users: { roles: shop().users!.roles, profile: profile as never } })
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'user_id' }))).not.toThrow()
    expect(() => validatePlugin(withProfile(uniqueByConstraint, { table: 'shop_by_constraint', column: 'user_id' }))).not.toThrow()
    // Core covers the profile table: no personal data source of the plugin's needs to list it.
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'user_id' }))).not.toThrow('refers to user accounts')
  })

  it('refuses a profile that is no table of the plugin\'s, no column referring to the account, not one row per account, or a table referring to accounts twice', () => {
    const withProfile = (table: unknown, profile: unknown) => shop({ db: { tables: { locations, extra: table as never }, migrationsFolder: 'migrations' }, users: { roles: shop().users!.roles, profile: profile as never } })
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles' }))).toThrow('users.profile must be { table, column }')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'user_id', extra: 1 }))).toThrow('users.profile must be { table, column }')
    expect(() => validatePlugin(withProfile(profiles, { table: 'other_profiles', column: 'user_id' }))).toThrow('users.profile: "other_profiles" is not one of the plugin\'s own tables (db.tables)')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'owner' }))).toThrow('users.profile: the table shop_profiles has no column "owner"')
    expect(() => validatePlugin(withProfile(profiles, { table: 'shop_profiles', column: 'id' }))).toThrow('users.profile: the column shop_profiles.id must refer to the user account (userReference)')
    expect(() => validatePlugin(withProfile(loose, { table: 'shop_loose', column: 'user_id' }))).toThrow('users.profile: the column shop_loose.user_id must be unique and not null (one row per account)')
    expect(() => validatePlugin(withProfile(twoAccounts, { table: 'shop_two', column: 'user_id' }))).toThrow('users.profile: the table shop_two refers to user accounts through another column too')
  })

  it('is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)', () => {
    const uploaded = { name: 'up', version: '1.0.0', description: 'x', sandbox: { author: null, capabilities: [], hosts: [], installedAt: new Date().toISOString() } }
    expect(() => setUntrustedPlugins([{ ...uploaded, users: { roles: { fan: {} } } } as ShadePlugin])).toThrow('users needs the users capability, which needs a trusted plugin')
    expect(() => setUntrustedPlugins([{ ...uploaded, server: { routes: [{ method: 'GET', path: '/x', auth: { user: 'x' }, handler: async () => null }] } } as ShadePlugin])).toThrow('server: user and token routes need a trusted plugin: GET /x (user: x)')
  })

  it('lists the roles on the consent, one line per scope, ability and users.roles.give, so an update that widens them asks again', () => {
    const before = derivedCapabilities(shop())
    expect(before.users?.lines).toEqual([
      'role customer', 'role customer everywhere', 'role customer: bookings.own',
      'role manager', 'role manager can give staff', 'role manager per locations', 'role manager: bookings.manage', 'role manager: bookings.own', 'role manager: bookings.read', 'role manager: staff.assign',
      'role staff', 'role staff per locations', 'role staff: bookings.manage', 'role staff: bookings.own', 'role staff: bookings.read',
      'route GET /bookings (bookings.read)'
    ])
    const users = (lines: string[]) => ({ users: { need: 'required', params: {}, lines } })
    // A new ability of a lower role reaches every role above it.
    const widened = derivedCapabilities(shop({ users: { roles: { customer: { can: ['bookings.own', 'bookings.delete'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff'] }], scope: 'locations' } } } }))
    expect(capabilitiesBeyond(widened, before)).toEqual(users(['role customer: bookings.delete', 'role manager: bookings.delete', 'role staff: bookings.delete']))
    // Removing a scope makes a role apply everywhere: a new line, so the update asks again.
    const unscoped = derivedCapabilities(shop({ users: { roles: { customer: { can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'] }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff'] }] } } } }))
    expect(capabilitiesBeyond(unscoped, before)).toEqual(users(['role manager everywhere', 'role staff everywhere']))
    // Widening can give (here with the manager's scope removed), or sharing a role, is new too; taking an ability away is not.
    const giving = shop({ shares: { userRoles: ['staff'] }, users: { roles: { customer: {}, staff: { includes: ['customer'], can: ['bookings.read'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff', 'customer'] }] } } } })
    expect(() => validatePlugin(giving)).not.toThrow()
    expect(capabilitiesBeyond(derivedCapabilities(giving), before)).toEqual(users(['role manager can give customer', 'role manager everywhere', 'shared role staff']))
    // Making a role the default is new too: every account gets it.
    const defaulted = derivedCapabilities(shop({ users: { roles: { customer: { default: true, can: ['bookings.own'] }, staff: { includes: ['customer'], can: ['bookings.read', 'bookings.manage'], scope: 'locations' }, manager: { includes: ['staff'], can: ['staff.assign', { ability: 'users.roles.give', roles: ['staff'] }], scope: 'locations' } } } }))
    expect(capabilitiesBeyond(defaulted, before)).toEqual(users(['role customer for every account']))
  })
})
