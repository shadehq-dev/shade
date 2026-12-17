import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { derivedCapabilities } from '../../../../../kernel/modules/capabilities/index.ts'
import { validateModule } from '../../../../../kernel/modules/loader.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { loadEntryProbe, PAGES, POSTS, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { SYSTEM_ACTOR_ID } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, listEntries, listPublicEntries, publishEntry } from '../../../../../modules/content/entries/server/collections.ts'
import { getPublicSite, readModuleModel } from '../../../../../modules/delivery/content-delivery/server/public.ts'
import { testContext } from '../../../../testing/context.ts'

/*
 * The read API's manifest part (decision 0012): a module's read models under its own prefix, /api/v1/content/<module>, and its
 * parts of the site data, served to a read token, run as the module's reader: what its `uses` let it read, never a
 * write, never another module's drafts. Core's own read routes and site keys stay core's, and two modules never share
 * one.
 */

const requires = { 'entry-probe': '^0.1.0' }
const shelf = defineModule({
  name: 'shelf',
  version: '0.1.0',
  shade: '*',
  description: 'Test only: read models',
  requires,
  uses: ['content.read', 'collections.entry-probe-posts.read', 'collections.entry-probe-posts.create'],
  // Paths under the module's prefix: core serves them at /api/v1/content/shelf/….
  read: {
    routes: [
      { path: '/posts', summary: 'Its posts, as its reader', handler: async ctx => ({ actor: ctx.actor, total: (await listEntries(ctx, POSTS, {})).total }) },
      // A reader writes nothing, whatever the module's uses say.
      { path: '/write', summary: 'Tries to write', handler: async ctx => createEntry(ctx, POSTS, { data: { title: 'No', slug: 'no' } }) },
      // Past the services, straight on the database handle it is given: still no write.
      { path: '/raw', summary: 'Writes with SQL', handler: async ctx => ctx.db.execute(sql`create table shelf_raw (id int)`) },
      // Its first statement turns the transaction back to read-write, then writes: too late, core ran one first.
      { path: '/reopen', summary: 'Asks for read-write first', handler: async (ctx) => {
        await ctx.db.execute(sql`set transaction read write`)
        return ctx.db.execute(sql`create table shelf_reopen (id int)`)
      } },
      // Another module's drafts: not in its uses.
      { path: '/drafts', summary: 'Tries to read pages', handler: async ctx => listEntries(ctx, PAGES, {}) },
      // What is published on the site: any reader with content.read may read it.
      { path: '/public', summary: 'Published pages', handler: async ctx => (await listPublicEntries(ctx, PAGES, {})).items.map(item => item.data.title) },
      { path: '/shelf.css', summary: 'A stylesheet', handler: async () => new Response('.shelf{color:red}', { headers: { 'content-type': 'text/css' } }) },
      // After the literal paths: the first route that matches serves.
      { path: '/:slug', summary: 'One by its slug', handler: async (_ctx, request) => ({ slug: request.params.slug, query: request.query }) }
    ],
    site: {
      keys: ['shelf'],
      read: async (ctx, locale) => {
        if (locale === 'de') await ctx.db.execute(sql`create table shelf_site (id int)`)
        return { shelf: { locale }, settings: 'not taken', extra: 'not declared' }
      }
    }
  }
})

describe('the read slot (static)', () => {
  const plugin = (read: unknown) => defineModule({ name: 'reader', version: '0.1.0', shade: '*', description: 'Test only', read: read as never })
  const route = (path: string) => ({ path, summary: 'x', handler: async () => null })

  it('refuses core\'s read routes and site keys, and paths it can\'t serve', () => {
    // A module's name is its read models' prefix: one named like a core read route serves none.
    for (const segment of ['site', 'media', 'data', 'collections', 'module-sites']) {
      const named = defineModule({ name: segment, version: '0.1.0', shade: '*', description: 'Test only', read: { routes: [route('/x')] } })
      expect(() => validateModule(named), segment).toThrow(`/api/v1/content/${segment} is core's`)
    }
    // Paths are the module's own below its prefix: a core segment, or a :name first, is fine there.
    expect(() => validateModule(plugin({ routes: [route('/site'), route('/:any')] }))).not.toThrow()
    expect(() => validateModule(plugin({ routes: [route('pages')] }))).toThrow(/a path such as \/pages\/by-slug/)
    expect(() => validateModule(plugin({ routes: [{ path: '/pages', handler: async () => null }] }))).toThrow(/needs a summary/)
    expect(() => validateModule(plugin({ routes: [route('/pages'), route('/pages')] }))).toThrow(/declared twice/)
    expect(() => validateModule(plugin({ site: { keys: ['settings'], read: async () => ({}) } }))).toThrow(/read\.site key "settings" is core's/)
    expect(() => validateModule(plugin({ shelves: [] }))).toThrow(/read\.shelves is not a part SHADE knows/)
    expect(() => validateModule(plugin({ routes: [route('/pages')], site: { keys: ['navigation'], read: async () => ({}) } }))).not.toThrow()
  })
})

/** Postgres' read_only_sql_transaction. */
const READ_ONLY_TRANSACTION = '25006'
/** Postgres' active_sql_transaction: the read-write mode asked for after a statement of the transaction ran. */
const ACTIVE_SQL_TRANSACTION = '25001'

describe('the read slot', () => {
  let test: TestDatabase

  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never })
    await loadEntryProbe(test, { plugins: [shelf] })
  })
  afterEach(async () => {
    await test.drop()
  })

  const context = (actor: ServiceContext['actor']): ServiceContext => testContext(test.db, { actor, via: 'api' })
  /** A read token's context, as the read API's middleware makes it. */
  const token = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', token: { kind: 'read', actions: [] } })
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })

  it('runs a read model as the module\'s reader, whoever\'s token calls it', async () => {
    await createEntry(admin(), POSTS, { data: { title: 'Nieuws', slug: 'nieuws' } })
    expect(await readModuleModel(token(), '/shelf/posts')).toEqual({ actor: { id: SYSTEM_ACTOR_ID, role: 'package', name: 'package:shelf', plugin: 'shelf', readOnly: true }, total: 1 })
    // Never a write, though its uses list one and the token is an admin's.
    await expect(readModuleModel(token(), '/shelf/write')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await test.owner.$count(tables.auditLog)).toBe(1)
    // Nothing its uses don't list: another module's drafts.
    await expect(readModuleModel(token(), '/shelf/drafts')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('runs a read model and a site part in a read-only transaction, so not even its own SQL writes', async () => {
    await expect(readModuleModel(token(), '/shelf/raw')).rejects.toMatchObject({ cause: expect.objectContaining({ code: READ_ONLY_TRANSACTION }) })
    await test.owner.update(tables.settings).set({ values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'de', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never })
    await expect(getPublicSite(token(), 'de')).rejects.toMatchObject({ cause: expect.objectContaining({ code: READ_ONLY_TRANSACTION }) })
    const made = await test.owner.execute(sql`select to_regclass('shelf_raw') as raw, to_regclass('shelf_site') as site`)
    expect([...made][0]).toEqual({ raw: null, site: null })
  })

  it('keeps the transaction read-only when the read model\'s first statement asks for read-write', async () => {
    // Postgres: "transaction read-write mode must be set before any query", and core already ran one.
    await expect(readModuleModel(token(), '/shelf/reopen')).rejects.toMatchObject({ cause: expect.objectContaining({ code: ACTIVE_SQL_TRANSACTION }) })
    const made = await test.owner.execute(sql`select to_regclass('shelf_reopen') as reopen`)
    expect([...made][0]).toEqual({ reopen: null })
  })

  it('reads what is published on the site, with params, query and answers of its own', async () => {
    const page = await createEntry(admin(), PAGES, { data: { title: 'Over ons', slug: 'over-ons' } })
    await createEntry(admin(), PAGES, { data: { title: 'Concept', slug: 'concept' } })
    await publishEntry(admin(), PAGES, page.id, {})
    expect(await readModuleModel(token(), '/shelf/public')).toEqual(['Over ons'])
    expect(await readModuleModel(token(), '/shelf/over%20ons', { locale: 'en' })).toEqual({ slug: 'over ons', query: { locale: 'en' } })
    const css = await readModuleModel(token(), '/shelf/shelf.css') as Response
    expect(css.headers.get('content-type')).toBe('text/css')
    // A path no read model serves, and `..` as a value: not found.
    await expect(readModuleModel(token(), '/shelf/a/b')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(readModuleModel(token(), '/shelf/..')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('needs content.read, and serves nothing while the module is off', async () => {
    await expect(readModuleModel(context(null), '/shelf/posts')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    setInstalledModuleSwitch(['entry-probe', 'shelf'], ['entry-probe'])
    await expect(readModuleModel(token(), '/shelf/posts')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(await getPublicSite(token())).not.toHaveProperty('shelf')
  })

  it('adds its declared keys to the site data, in the language asked for, and nothing else', async () => {
    const site = await getPublicSite(token(), 'en') as Record<string, unknown>
    expect(site.shelf).toEqual({ locale: 'en' })
    expect(site).not.toHaveProperty('extra')
    // Core's own keys stay core's.
    expect(site.settings).toMatchObject({ siteName: 'Voorbeeld' })
  })

  it('serves a module\'s read models only under that module\'s prefix, so two plugins never meet', async () => {
    const twin = defineModule({ name: 'twin', version: '0.1.0', shade: '*', description: 'Test only', uses: ['content.read'], read: { routes: [{ path: '/posts', summary: 'The same path as shelf\'s', handler: async () => 'twin' }] } })
    await loadEntryProbe(test, { plugins: [shelf, twin] })
    expect(await readModuleModel(token(), '/twin/posts')).toBe('twin')
    expect(await readModuleModel(token(), '/shelf/posts')).toMatchObject({ total: 0 })
    // Never without the prefix, never under another module's.
    await expect(readModuleModel(token(), '/posts')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(readModuleModel(token(), '/public')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(readModuleModel(token(), '/twin/public')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // The consent screen names the address it is served at.
    expect(derivedCapabilities(twin).content?.lines).toEqual(['GET /api/v1/content/twin/posts'])
  })

  it('refuses a second plugin on the same site key', async () => {
    const keys = defineModule({ name: 'keys', version: '0.1.0', shade: '*', description: 'Test only', read: { site: { keys: ['shelf'], read: async () => ({}) } } })
    await expect(loadEntryProbe(test, { plugins: [shelf, keys] })).rejects.toThrow('The keys and shelf plugins both give the site data\'s "shelf"')
  })
})
