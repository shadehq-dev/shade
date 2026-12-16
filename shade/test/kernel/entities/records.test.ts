import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../exports/tables-all.ts'
import { entityActionsOf, validateEntities } from '../../../kernel/entities/index.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { forModule, type ServiceContext } from '../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../kernel/db/testing.ts'
import { isShadeError } from '../../../kernel/errors.ts'
import { registerActions, resetPermissions } from '../../../kernel/permissions.ts'
import { setCustomRoles } from '../../../modules/team/team/shared/roles.ts'
import { entityRoutes, type EntityRoute } from '../../../modules/content/entries/server/entity-routes.ts'
import type { EntityDescriptor } from '../../../modules/content/entries/shared/records.ts'
import { recordService, registerEntityService, unregisterEntityServices } from '../../../modules/content/entries/server/entities.ts'
import { testContext } from '../../testing/context.ts'
import { CREATE_WIDGETS_TABLE, widgetsEntity, widgetsTable } from '../../testing/fixtures/entities.ts'
import type { Actor } from '../../../kernel/actor.ts'

/*
 * The generated record service, its routes and its permissions (RS5b), on a test entity (`test-entities.widgets`,
 * shade/test/testing/fixtures/entities.ts) through every route: paging, filters, patch, a row condition that hides
 * another account's rows, a refused permission, a refused field, the module's save checks and the trash.
 */

const ACCOUNT_A = '00000000-0000-4000-8000-00000000000a'
const ACCOUNT_B = '00000000-0000-4000-8000-00000000000b'

const admin = (): Actor => ({ id: '00000000-0000-4000-8000-0000000000aa', role: 'admin', name: 'Admin' })
const ownOnly = (id: string): Actor => ({ id, role: 'editor', customRole: 'own-only', name: `Editor ${id}` })
const locked = (): Actor => ({ id: '00000000-0000-4000-8000-0000000000cc', role: 'editor', customRole: 'locked-fields', name: 'Locked' })
const plainEditor = (): Actor => ({ id: '00000000-0000-4000-8000-0000000000dd', role: 'editor', name: 'Plain' })

describe('the generated record service, routes and permissions (RS5b)', () => {
  let test: TestDatabase
  let routes: EntityRoute[]

  const ctx = (actor: Actor | null): ServiceContext => forModule(testContext(test.db, { actor }), 'test-entities')
  const route = (method: EntityRoute['method'], path: string): EntityRoute => {
    const found = routes.find(candidate => candidate.method === method && candidate.path === path)
    if (!found) throw new Error(`No generated route ${method} ${path}`)
    return found
  }
  const list = (actor: Actor | null, query: Record<string, string> = {}) => route('GET', '/test-entities/widgets').run(ctx(actor), { params: {}, query, body: undefined })
  const create = (actor: Actor | null, body: unknown) => route('POST', '/test-entities/widgets').run(ctx(actor), { params: {}, query: {}, body })
  const show = (actor: Actor | null, id: string) => route('GET', '/test-entities/widgets/:id').run(ctx(actor), { params: { id }, query: {}, body: undefined })
  const patch = (actor: Actor | null, id: string, body: unknown) => route('PATCH', '/test-entities/widgets/:id').run(ctx(actor), { params: { id }, query: {}, body })
  const remove = (actor: Actor | null, id: string) => route('DELETE', '/test-entities/widgets/:id').run(ctx(actor), { params: { id }, query: {}, body: undefined })

  const refusal = async (promise: Promise<unknown>): Promise<string | undefined> => {
    try {
      await promise
    } catch (error) {
      if (isShadeError(error)) return `${error.code}:${error.key}`
      throw error
    }
    return undefined
  }

  beforeAll(async () => {
    test = await createTestDatabase()
    await test.owner.execute(sql`DROP TABLE IF EXISTS test_entity_widgets`)
    await test.owner.execute(sql.raw(CREATE_WIDGETS_TABLE))
    // RS5c: every write of the generated service is audited now, and the audit log's actor must be a team member.
    for (const [id, name, role] of [
      ['00000000-0000-4000-8000-0000000000aa', 'Admin', 'admin'],
      [ACCOUNT_A, 'Editor A', 'editor'],
      [ACCOUNT_B, 'Editor B', 'editor'],
      ['00000000-0000-4000-8000-0000000000cc', 'Locked', 'editor'],
      ['00000000-0000-4000-8000-0000000000dd', 'Plain', 'editor']
    ] as const) {
      await test.owner.insert(tables.teamMembers).values({ id, email: `${id}@example.org`, name, role }).onConflictDoNothing()
    }
    validateEntities([widgetsEntity])
    registerActions('test-entities', entityActionsOf([widgetsEntity]) as never, { editor: ['test-entities.widgets.read'] } as never)
    setCustomRoles([
      { key: 'own-only', grants: [
        { action: 'test-entities.widgets.read', entries: 'own' },
        { action: 'test-entities.widgets.create' },
        { action: 'test-entities.widgets.update', entries: 'own' },
        { action: 'test-entities.widgets.delete', entries: 'own' }
      ] },
      { key: 'locked-fields', grants: [
        { action: 'test-entities.widgets.read', fields: { amount: 'hidden' } },
        { action: 'test-entities.widgets.update', fields: { amount: 'hidden' } }
      ] }
    ])
    registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))
    routes = entityRoutes()
  })

  afterAll(async () => {
    unregisterEntityServices()
    resetPermissions()
    await test.drop()
  })

  beforeEach(async () => {
    await test.owner.execute(sql`DELETE FROM test_entity_widgets`)
  })

  it('serves every route of the entity: create, get, list, patch, delete to the trash', async () => {
    // RS5i: core's own entities register too (contacts); this test serves the test entity's routes.
    expect(routes.filter(route => route.path.startsWith('/test-entities')).map(route => `${route.method} ${route.path}`).sort()).toEqual([
      'DELETE /test-entities/widgets/:id',
      'GET /test-entities/widgets',
      'GET /test-entities/widgets/:id',
      'GET /test-entities/widgets/descriptor',
      'PATCH /test-entities/widgets/:id',
      'POST /test-entities/widgets'
    ])
    const created = await create(admin(), { data: { title: 'Alpha', amount: 10, kind: 'a', owner: ACCOUNT_A, seo: { heading: 'Alpha SEO' } } }) as { id: string, data: Record<string, unknown>, meta: { createdBy: string | null } }
    expect(created.data).toMatchObject({ title: 'Alpha', amount: 10, kind: 'a', owner: ACCOUNT_A, seo: { heading: 'Alpha SEO' }, published: false })
    expect(created.meta.createdBy).toBe('00000000-0000-4000-8000-0000000000aa')

    const got = await show(admin(), created.id) as typeof created
    expect(got.data.title).toBe('Alpha')

    // Patch: only the fields sent change.
    const patched = await patch(admin(), created.id, { data: { title: 'Alpha two' } }) as typeof created
    expect(patched.data).toMatchObject({ title: 'Alpha two', amount: 10, kind: 'a' })

    // Delete to the trash: the row is kept with `deletedAt`, out of the default list, in `trashed=only`.
    await remove(admin(), created.id)
    expect(await refusal(show(admin(), created.id))).toContain('NOT_FOUND')
    const trashed = await list(admin(), { trashed: 'only' }) as { items: { id: string }[] }
    expect(trashed.items.map(item => item.id)).toEqual([created.id])
  })

  it('lists with keyset paging, filters, sort and search', async () => {
    for (const [title, kind, amount] of [['Alpha', 'a', 1], ['Beta', 'a', 2], ['Gamma', 'b', 3], ['Delta', 'b', 4], ['Epsilon', 'a', 5]] as const) {
      await create(admin(), { data: { title, kind, amount } })
    }
    const first = await list(admin(), { limit: '2', sort: 'title' }) as { items: { data: { title: string } }[], next?: string }
    expect(first.items.map(item => item.data.title)).toEqual(['Alpha', 'Beta'])
    expect(first.next).toBeDefined()
    const second = await list(admin(), { limit: '2', sort: 'title', after: first.next! }) as typeof first
    expect(second.items.map(item => item.data.title)).toEqual(['Delta', 'Epsilon'])
    expect(second.next).toBeDefined() // five rows, two pages of two: a next page follows
    const last = await list(admin(), { limit: '2', sort: 'title', after: second.next! }) as typeof first
    expect(last.items.map(item => item.data.title)).toEqual(['Gamma'])
    expect(last.next).toBeUndefined()
    expect(await refusal(list(admin(), { after: 'not-a-cursor' }))).toContain('VALIDATION')

    // Filters from the field kinds, and search over the text fields.
    const filtered = await list(admin(), { where: JSON.stringify({ kind: { eq: 'a' }, amount: { gte: 2 } }) }) as { items: { data: { title: string } }[] }
    expect(filtered.items.map(item => item.data.title).sort()).toEqual(['Beta', 'Epsilon'])
    const searched = await list(admin(), { search: 'amm' }) as { items: { data: { title: string } }[] }
    expect(searched.items.map(item => item.data.title)).toEqual(['Gamma'])
    const sorted = await list(admin(), { sort: '-amount' }) as { items: { data: { amount: number } }[] }
    expect(sorted.items.map(item => item.data.amount)).toEqual([5, 4, 3, 2, 1])
  })

  it('refuses a value the field kinds’ schemas refuse, and the module’s save check', async () => {
    expect(await refusal(create(admin(), { data: { title: 'Bad', kind: 'x' } }))).toContain('VALIDATION')
    expect(await refusal(create(admin(), { data: { title: 'forbidden' } }))).toContain('VALIDATION')
    expect(await refusal(create(admin(), { data: {} }))).toContain('VALIDATION') // the required title is missing
  })

  it('applies the row condition to every query: another account’s rows are hidden', async () => {
    const mine = await create(ownOnly(ACCOUNT_A), { data: { title: 'Mine', owner: ACCOUNT_A } }) as { id: string }
    const theirs = await create(ownOnly(ACCOUNT_B), { data: { title: 'Theirs', owner: ACCOUNT_B } }) as { id: string }

    // The custom role's `own` condition on read: only the actor's own rows list, and the other's is not found.
    const listed = await list(ownOnly(ACCOUNT_A)) as { items: { id: string, data: { title: string } }[] }
    expect(listed.items.map(item => item.data.title)).toEqual(['Mine'])
    expect(await refusal(show(ownOnly(ACCOUNT_A), theirs.id))).toContain('NOT_FOUND')
    // On update as well: patching the other's row is not found, their own is patched.
    expect(await refusal(patch(ownOnly(ACCOUNT_A), theirs.id, { data: { title: 'Nope' } }))).toContain('NOT_FOUND')
    const patched = await patch(ownOnly(ACCOUNT_A), mine.id, { data: { title: 'Mine two' } }) as { data: { title: string } }
    expect(patched.data.title).toBe('Mine two')
    // An admin has no condition: every row lists.
    const all = await list(admin()) as { items: { id: string }[] }
    expect(all.items.map(item => item.id).sort()).toEqual([mine.id, theirs.id].sort())
  })

  it('refuses a permission the actor holds no grant of', async () => {
    const created = await create(admin(), { data: { title: 'Alpha' } }) as { id: string }
    // The editor's defaults grant only the read of the entity.
    expect((await list(plainEditor()) as { items: unknown[] }).items).toHaveLength(1)
    expect(await refusal(create(plainEditor(), { data: { title: 'Nope' } }))).toContain('FORBIDDEN')
    expect(await refusal(patch(plainEditor(), created.id, { data: { title: 'Nope' } }))).toContain('FORBIDDEN')
    expect(await refusal(remove(plainEditor(), created.id))).toContain('FORBIDDEN')
    // Anonymous: unauthorized before anything.
    expect(await refusal(list(null))).toContain('UNAUTHORIZED')
  })

  it('refuses a field the actor’s grant hides, and leaves it out of reads', async () => {
    const created = await create(admin(), { data: { title: 'Alpha', amount: 7 } }) as { id: string }
    // `amount` is hidden for the locked-fields role: sent, the write is refused; read, it is left out.
    expect(await refusal(patch(locked(), created.id, { data: { amount: 8 } }))).toContain('VALIDATION')
    const listed = await list(locked()) as { items: { data: Record<string, unknown> }[] }
    expect(listed.items[0]!.data).toMatchObject({ title: 'Alpha' })
    expect(listed.items[0]!.data.amount).toBeUndefined()
    const patched = await patch(locked(), created.id, { data: { title: 'Alpha two' } }) as { data: Record<string, unknown> }
    expect(patched.data).toMatchObject({ title: 'Alpha two' })
    expect(patched.data.amount).toBeUndefined()
  })

  it('serves the descriptor (RS5e) of the entity: fields, list columns, filters, sorts and permissions', async () => {
    expect(routes.map(route => `${route.method} ${route.path}`).sort()).toContain('GET /test-entities/widgets/descriptor')
    const descriptor = await route('GET', '/test-entities/widgets/descriptor').run(ctx(admin()), { params: {}, query: {}, body: undefined }) as EntityDescriptor
    expect(descriptor.module).toBe('test-entities')
    expect(descriptor.name).toBe('widgets')
    expect(descriptor.path).toBe('/api/test-entities/widgets')
    expect(descriptor.labels).toEqual({ singular: 'Widget', plural: 'Widgets' })
    expect(descriptor.trash).toBe(true)
    expect(descriptor.permissions).toEqual({
      read: 'test-entities.widgets.read',
      create: 'test-entities.widgets.create',
      update: 'test-entities.widgets.update',
      delete: 'test-entities.widgets.delete'
    })
    // The form's fields are the declaration's, in order; the list's columns are the scalar leaves, the group's flattened.
    expect(descriptor.fields.map(field => field.name)).toEqual(['title', 'amount', 'published', 'kind', 'owner', 'seo'])
    expect(descriptor.list.columns.map(column => column.path)).toEqual(['title', 'amount', 'published', 'kind', 'seo.heading'])
    // The filters are the filterable fields with their column's type; the select's choices come along. The `refersTo`
    // field (`owner`, stored as `owner_id`) is neither listed nor filtered.
    expect(descriptor.list.filters).toEqual([
      { path: 'title', label: 'Title', kind: 'text', type: 'text' },
      { path: 'amount', label: 'Amount', kind: 'number', type: 'number' },
      { path: 'published', label: 'Published', kind: 'toggle', type: 'boolean' },
      { path: 'kind', label: 'Kind', kind: 'select', type: 'text', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
      { path: 'seo.heading', label: 'SEO heading', kind: 'text', type: 'text' }
    ])
    expect(descriptor.list.search).toBe(true) // `title` is a text field asking for search
    expect(descriptor.list.sorts).toEqual(['title', 'amount', 'published', 'kind', 'seo.heading', 'createdAt', 'updatedAt', 'id'])
    // Read is checked: an actor with no grant of it gets nothing.
    expect(await refusal(route('GET', '/test-entities/widgets/descriptor').run(ctx(null), { params: {}, query: {}, body: undefined }))).toContain('UNAUTHORIZED')
  })
})
