import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { databaseBefore, type DatabaseBefore } from '../testing/migrations.ts'
import { TEST_DATABASE_URL } from '../../kernel/db/testing.ts'
import type { Actor } from '../../kernel/actor.ts'
import type { Action } from '../../kernel/actions.ts'
import { can, entryLimitOf, fieldRulesOf, givableRolesOf, registerActions, registerCollectionActions, resetPermissions, roleGrants, setCustomRoles, type Grant } from '../../kernel/permissions.ts'

/*
 * Roles as grants (migration 0071, decision 0050 points 2, 3 and 10, P1b part 2): a database migrated up to 0070, with
 * custom roles as they were written before (an admin's with field rules and entry limits, a plugin's with `manages`,
 * an empty one), then the migration. Each role's actions, rules, limits and `manages` become one list of grants, the
 * same the role service builds (`roleGrants`), the old columns are gone, and every member's permissions come out the
 * same.
 */

const BLOG = {
  actions: ['content.read', 'collections.posts.read', 'collections.posts.update', 'collections.posts.publish', 'collections.posts.delete', 'collections.notes.read', 'content.read'],
  // `ghost`: a collection the role holds no action of, whose rules and limit narrowed nothing.
  fieldRules: { posts: { body: 'read', secret: 'hidden' }, ghost: { title: 'hidden' } },
  entryLimits: { posts: 'own', ghost: 'group' }
} as const

describe.skipIf(!TEST_DATABASE_URL)('custom roles as grants (migration 0071)', () => {
  let before: DatabaseBefore
  let rows: { key: string, grants: Grant[], required: string[], declared: string[], plugin: string | null }[]

  beforeAll(async () => {
    before = await databaseBefore('0071_team_role_grants')
    await before.query(`insert into custom_roles (key, name, actions, field_rules, entry_limits) values
      ('blog', 'Blog', '${JSON.stringify(BLOG.actions)}', '${JSON.stringify(BLOG.fieldRules)}', '${JSON.stringify(BLOG.entryLimits)}'),
      ('none', 'None', '[]', '{}', '{}')`)
    await before.query(`insert into custom_roles (key, name, actions, plugin, required, manages, declared) values
      ('shop.manager', 'Manager', '["shop.orders.read", "shop.stock.manage"]', 'shop', '["shop.orders.read"]', '["shop.manager", "shop.clerk"]', '["shop.stock.manage"]'),
      ('shop.clerk', 'Clerk', '["shop.stock.manage"]', 'shop', '["shop.stock.manage"]', '[]', '[]')`)
    await before.migrate()
    rows = await before.query(`select key, grants, required, declared, plugin from custom_roles order by key`)
  })

  afterAll(async () => {
    await before?.drop()
  })

  afterEach(() => resetPermissions())

  it('turns each role\'s actions, rules, limits and manages into grants, as the role service builds them', () => {
    const byKey = new Map(rows.map(row => [row.key, row]))
    expect(byKey.get('blog')!.grants).toEqual(roleGrants({ actions: BLOG.actions, fieldRules: BLOG.fieldRules, entryLimits: BLOG.entryLimits }))
    expect(byKey.get('blog')!.grants).toEqual([
      { action: 'collections.notes.read' },
      { action: 'collections.posts.delete', fields: { body: 'read', secret: 'hidden' }, entries: 'own' },
      { action: 'collections.posts.publish', fields: { body: 'read', secret: 'hidden' }, entries: 'own' },
      { action: 'collections.posts.read', fields: { body: 'read', secret: 'hidden' } },
      { action: 'collections.posts.update', fields: { body: 'read', secret: 'hidden' }, entries: 'own' },
      { action: 'content.read' }
    ])
    expect(byKey.get('none')!.grants).toEqual([])
    expect(byKey.get('shop.manager')!.grants).toEqual([
      { action: 'shop.orders.read' },
      { action: 'shop.stock.manage' },
      { action: 'team.roles.give', roles: ['shop.manager', 'shop.clerk'] }
    ])
    expect(byKey.get('shop.clerk')!.grants).toEqual([{ action: 'shop.stock.manage' }])
  })

  it('keeps what a plugin role declared, and drops the old columns', async () => {
    expect(rows.find(row => row.key === 'shop.manager')).toMatchObject({ plugin: 'shop', required: ['shop.orders.read'], declared: ['shop.stock.manage'] })
    const columns = await before.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'custom_roles' order by column_name`)
    expect(columns.map(column => column.column_name)).toEqual(['created_at', 'declared', 'description', 'grants', 'key', 'name', 'plugin', 'required', 'updated_at'])
  })

  it('gives every member the same permissions as before', () => {
    registerCollectionActions([{ slug: 'posts' }, { slug: 'notes' }, { slug: 'ghost' }] as never)
    registerActions('shop', { 'shop.orders.read': [], 'shop.stock.manage': [] } as never)
    setCustomRoles(rows.map(row => ({ key: row.key, name: row.key, grants: row.grants, plugin: row.plugin })))
    const member = (customRole: string): Actor => ({ id: '00000000-0000-4000-8000-000000000001', role: 'editor', name: customRole, customRole })

    const blog = member('blog')
    for (const verb of ['read', 'create', 'update', 'publish', 'delete']) {
      for (const collection of ['posts', 'notes', 'ghost']) {
        const action = `collections.${collection}.${verb}`
        expect(can(blog, action as Action), action).toBe(BLOG.actions.includes(action as never))
      }
    }
    expect(can(blog, 'content.read')).toBe(true)
    expect(fieldRulesOf(blog, 'posts')).toEqual(BLOG.fieldRules.posts)
    expect(entryLimitOf(blog, 'posts')).toBe('own')
    // The rules and limit of a collection it can't touch narrowed nothing before, and are gone.
    expect(fieldRulesOf(blog, 'ghost')).toEqual({})
    expect(entryLimitOf(blog, 'ghost')).toBeNull()
    expect(givableRolesOf(blog)).toEqual([])

    expect(givableRolesOf(member('shop.manager'))).toEqual(['shop.manager', 'shop.clerk'])
    expect(givableRolesOf(member('shop.clerk'))).toEqual([])
    expect(can(member('shop.clerk'), 'shop.stock.manage' as Action)).toBe(true)
    expect(can(member('none'), 'content.read')).toBe(false)
  })
})
