import { pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import type { ShadePlugin } from '../../../platform/plugins/define'
import { abilitiesBeyond, pluginAbilities } from '../../../platform/plugins/abilities'
import { withRequirementsMet } from '../../../platform/plugins/requires'
import { loadPlugins, setUploadedPlugins, validatePlugin } from '../../../exports/plugins'

/*
 * The manifest's `visitorGroups` (decision 0011), checked when a plugin loads and when `shade-plugin build` packages
 * it: names, includes, scopes, assigns, the abilities its routes need, and what a plugin that requires it may check.
 */

const locations = pgTable('shop_locations', { id: uuid('id').primaryKey(), name: text('name').notNull() })
const unusedDb = {} as never

/** A plugin with groups; tests break one rule at a time. */
function shop(extra: Partial<ShadePlugin> = {}, name = 'shop'): ShadePlugin {
  return {
    name,
    version: '1.0.0',
    description: 'Test plugin',
    db: { tables: { locations }, migrationsFolder: 'migrations' },
    visitorGroups: {
      customer: { abilities: ['bookings.own'] },
      staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'], scope: 'locations' },
      manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff'], scope: 'locations' }
    },
    server: { routes: [{ method: 'GET', path: '/bookings', auth: { visitor: 'bookings.read' }, handler: async () => [] }] },
    ...extra
  }
}

const groupsWith = (groups: unknown) => shop({ visitorGroups: groups as never })

describe('visitor groups in the manifest (decision 0011)', () => {
  it('accepts layered groups with a scope on one of the plugin\'s own tables, and routes that need their abilities', () => {
    expect(() => validatePlugin(shop())).not.toThrow()
  })

  it('refuses includes of an unknown group, of itself, and includes in a cycle', () => {
    expect(() => validatePlugin(groupsWith({ staff: { includes: ['clerk'] } }))).toThrow('visitor group "staff" includes "clerk", which the plugin does not declare')
    expect(() => validatePlugin(groupsWith({ staff: { includes: ['staff'] } }))).toThrow('visitor group "staff" includes itself')
    expect(() => validatePlugin(groupsWith({ hen: { includes: ['egg'] }, egg: { includes: ['hen'] } }))).toThrow('visitor groups "hen" → "egg" → "hen" include each other in a cycle')
  })

  it('refuses assigns of a group at the same level or above, of itself, or of an unknown one', () => {
    const groups = { staff: { abilities: ['bookings.read'] }, clerk: { abilities: ['bookings.read'] }, manager: { includes: ['staff'] } }
    expect(() => validatePlugin(groupsWith({ ...groups, manager: { includes: ['staff'], assigns: ['manager'] } }))).toThrow('visitor group "manager" assigns itself')
    // A group beside it, not below it.
    expect(() => validatePlugin(groupsWith({ ...groups, manager: { includes: ['staff'], assigns: ['clerk'] } }))).toThrow('visitor group "manager" assigns "clerk", which is not below it')
    // A group above it.
    expect(() => validatePlugin(groupsWith({ ...groups, staff: { assigns: ['manager'] } }))).toThrow('visitor group "staff" assigns "manager", which is not below it')
    expect(() => validatePlugin(groupsWith({ ...groups, manager: { includes: ['staff'], assigns: ['owner'] } }))).toThrow('visitor group "manager" assigns "owner", which the plugin does not declare')
  })

  it('refuses groups per different tables that include each other or give one ability, so inScope never reads one table\'s ids as another\'s', () => {
    const teams = pgTable('shop_teams', { id: uuid('id').primaryKey(), name: text('name').notNull() })
    const withTeams = (groups: unknown) => shop({ db: { tables: { locations, teams }, migrationsFolder: 'migrations' }, visitorGroups: groups as never })
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', abilities: ['bookings.read'] }, lead: { scope: 'teams', includes: ['staff'] } })))
      .toThrow('visitor group "lead" is given per teams, so it cannot include "staff", which is given per locations')
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', abilities: ['bookings.read'] }, auditor: { scope: 'teams', abilities: ['bookings.read'] } })))
      .toThrow('visitor ability "bookings.read" is given by groups per locations and per teams')
    // One table per ability is fine, and so is a group without a scope beside a scoped one: it never counts in inScope.
    expect(() => validatePlugin(withTeams({ staff: { scope: 'locations', abilities: ['bookings.read'] }, coach: { scope: 'teams', abilities: ['teams.read'] }, owner: { abilities: ['bookings.read'] } }))).not.toThrow()
  })

  it('refuses a scope that is not one of the plugin\'s own tables, and a scoped group assigning one without that scope', () => {
    expect(() => validatePlugin(groupsWith({ staff: { scope: 'teams' } }))).toThrow('visitor group "staff": scope "teams" is not one of the plugin\'s own tables (shop_teams in db.tables)')
    // Another plugin's table, or core's, is never a scope: only `<plugin>_<scope>` in its own db.tables.
    expect(() => validatePlugin(groupsWith({ staff: { scope: 'visitors' } }))).toThrow('scope "visitors" is not one of the plugin\'s own tables')
    const noId = pgTable('shop_rooms', { key: text('key').primaryKey() })
    expect(() => validatePlugin(shop({ db: { tables: { locations, noId }, migrationsFolder: 'migrations' }, visitorGroups: { staff: { scope: 'rooms' } } }))).toThrow('the scope table shop_rooms has no "id" column')
    expect(() => validatePlugin(groupsWith({ staff: {}, manager: { includes: ['staff'], assigns: ['staff'], scope: 'locations' } })))
      .toThrow('visitor group "manager" is given per locations, so it can only assign groups given per locations, not "staff"')
  })

  it('refuses a route needing an ability no group gives, and another plugin\'s ability unless it requires that plugin and a shared group gives it', async () => {
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { visitor: 'bookings.delete' }, handler: async () => null }] } })))
      .toThrow('route GET /x needs the visitor ability "bookings.delete", which none of the plugin\'s visitor groups gives')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { visitor: 'Bookings Read' }, handler: async () => null }] } })))
      .toThrow('is not an ability')
    expect(() => validatePlugin(shop({ server: { routes: [{ method: 'GET', path: '/x', auth: { visitor: 'bookings.read', extra: true } as never, handler: async () => null }] } })))
      .toThrow('auth must be \'visitor\' or { visitor: \'<ability>\' }, nothing else')

    const reader = (requires: Record<string, string> | undefined, ability = 'shop:bookings.read') => ({ name: 'reader', version: '1.0.0', description: 'Test', ...(requires ? { requires } : {}), server: { routes: [{ method: 'GET', path: '/x', auth: { visitor: ability }, handler: async () => null }] } }) as ShadePlugin
    await expect(loadPlugins([shop({ shares: { visitorGroups: ['staff'] } }), reader(undefined)], { db: unusedDb, migrate: false }))
      .rejects.toThrow('route GET /x needs "shop:bookings.read", an ability of the shop plugin, which it does not require')
    await expect(loadPlugins([shop(), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no visitor group the shop plugin shares gives (shares.visitorGroups)')
    // `staff.assign` is the manager's, and the manager is not shared.
    await expect(loadPlugins([shop({ shares: { visitorGroups: ['staff'] } }), reader({ shop: '^1.0.0' }, 'shop:staff.assign')], { db: unusedDb, migrate: false }))
      .rejects.toThrow('which no visitor group the shop plugin shares gives')
    await expect(loadPlugins([shop({ shares: { visitorGroups: ['staff'] } }), reader({ shop: '^1.0.0' })], { db: unusedDb, migrate: false })).resolves.toBeDefined()
    // At the API's start, an update of shop that shares less leaves the reader out instead of stopping the instance.
    const met = withRequirementsMet([shop(), reader({ shop: '^1.0.0' })])
    expect(met.plugins.map(plugin => plugin.name)).toEqual(['shop'])
    expect(met.leftOut[0]!.problem).toContain('which no visitor group the shop plugin shares gives')
  })

  it('refuses prototype names, unknown keys, malformed parts and oversized lists', () => {
    expect(() => validatePlugin(groupsWith({ constructor: { abilities: ['x'] } }))).toThrow('visitor group "constructor" must be a short name')
    expect(() => validatePlugin(groupsWith(JSON.parse('{ "__proto__": { "abilities": ["x"] } }')))).toThrow('visitor group "__proto__" must be a short name')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: ['constructor'] } }))).toThrow('"constructor" is not a name')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: ['bookings.__proto__'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: ['toString'] } }))).toThrow('is not a name')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: ['x'], admin: true } }))).toThrow('visitor group "staff": "admin" is not one of abilities, includes, scope, assigns')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: 'bookings.read' } }))).toThrow('visitor group "staff": abilities must be a list')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: ['x', 'x'] } }))).toThrow('"x" is listed twice')
    expect(() => validatePlugin(groupsWith([{ abilities: ['x'] }]))).toThrow('visitorGroups must be { <group>: { abilities, includes, scope, assigns } }')
    expect(() => validatePlugin(groupsWith(new Map()))).toThrow('visitorGroups must be')
    expect(() => validatePlugin(groupsWith({ staff: { abilities: Array.from({ length: 101 }, (_, i) => `a${i}`) } }))).toThrow('has 101 names, more than 100')
    expect(() => validatePlugin(groupsWith(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`g${i}`, {}]))))).toThrow('visitorGroups has 51 groups, more than 50')
    expect(() => validatePlugin(groupsWith({ ['x'.repeat(61)]: {} }))).toThrow('must be a short name')
  })

  it('is no part of an uploaded plugin, which keeps public and session routes (platform plan rule 3)', () => {
    const uploaded = { name: 'up', version: '1.0.0', description: 'x', sandbox: { author: null, capabilities: [], hosts: [], installedAt: new Date().toISOString() } }
    expect(() => setUploadedPlugins([{ ...uploaded, visitorGroups: { fan: {} } } as ShadePlugin])).toThrow('may only have settings, routes, hooks, email and blocks')
    expect(() => setUploadedPlugins([{ ...uploaded, server: { routes: [{ method: 'GET', path: '/x', auth: { visitor: 'x' }, handler: async () => null }] } } as ShadePlugin])).toThrow('may only have public and session routes')
  })

  it('lists the groups on the consent, one line per scope, ability and assigns, so an update that widens them asks again', () => {
    const before = pluginAbilities(shop())
    expect(before.visitorGroups).toEqual([
      'customer', 'customer everywhere', 'customer: bookings.own',
      'manager', 'manager assigns staff', 'manager per locations', 'manager: bookings.manage', 'manager: bookings.own', 'manager: bookings.read', 'manager: staff.assign',
      'staff', 'staff per locations', 'staff: bookings.manage', 'staff: bookings.own', 'staff: bookings.read'
    ])
    expect(before.visitorRoutes).toEqual(['GET /bookings (bookings.read)'])
    // A new ability of a lower group reaches every group above it.
    const widened = pluginAbilities(shop({ visitorGroups: { customer: { abilities: ['bookings.own', 'bookings.delete'] }, staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'], scope: 'locations' }, manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff'], scope: 'locations' } } }))
    expect(abilitiesBeyond(widened, before)).toEqual({ visitorGroups: ['customer: bookings.delete', 'manager: bookings.delete', 'staff: bookings.delete'] })
    // Removing a scope makes a group apply everywhere: a new line, so the update asks again.
    const unscoped = pluginAbilities(shop({ visitorGroups: { customer: { abilities: ['bookings.own'] }, staff: { includes: ['customer'], abilities: ['bookings.read', 'bookings.manage'] }, manager: { includes: ['staff'], abilities: ['staff.assign'], assigns: ['staff'] } } }))
    expect(abilitiesBeyond(unscoped, before)).toEqual({ visitorGroups: ['manager everywhere', 'staff everywhere'] })
    // Widening assigns (here with the manager's scope removed), or sharing a group, is new too; taking an ability away is not.
    const assigns = shop({ shares: { visitorGroups: ['staff'] }, visitorGroups: { customer: {}, staff: { includes: ['customer'], abilities: ['bookings.read'], scope: 'locations' }, manager: { includes: ['staff'], assigns: ['staff', 'customer'], abilities: ['staff.assign'] } } })
    expect(() => validatePlugin(assigns)).not.toThrow()
    expect(abilitiesBeyond(pluginAbilities(assigns), before)).toEqual({ visitorGroups: ['manager assigns customer', 'manager everywhere'], sharedVisitorGroups: ['staff'] })
  })
})
