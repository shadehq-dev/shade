import '../../../blocks'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BlockNode } from '../../../blocks/types'
import type { ServiceContext } from '../../../platform/context'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { createLocalStorage } from '../../media/server/storage'
import { getPublicPage } from '../../publishing/server/public'
import '../../pages/server/pages'
import { builtinCollections, clearCollections, registerCollections } from '../shared'
import { createEntry, deleteEntry, publishEntry } from './collections'

/*
 * Links point at an entry of any collection with an address, by collection and id, without a foreign key (cleanup
 * step 4): a page, or a post's item page. The reference checks refuse what cannot be linked and protect what is.
 */
describe.skipIf(!TEST_DATABASE_URL)('links to entries', () => {
  let test: TestDatabase

  beforeAll(() => {
    registerCollections(builtinCollections)
    registerCollectionActions(builtinCollections)
  })
  afterAll(() => {
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
  })
  afterEach(async () => {
    await test.drop()
  })

  const admin = (): ServiceContext => ({
    db: test.db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via: 'admin',
    storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://cms.example.org/uploads' }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks
  })

  const cta = (link: unknown): BlockNode => ({
    id: 'cta',
    type: 'cta',
    variant: 'inline',
    props: { headline: 'Lees ook', body: '', primaryLabel: 'Open dag', primaryLink: link, secondaryLabel: '', secondaryLink: null }
  })

  it('links to a post’s item page, resolved to its path on the site, and keeps the post from being deleted', async () => {
    const template = await createEntry(admin(), 'pages', { data: { title: 'Bericht', slug: 'bericht', templateFor: 'posts', itemPath: 'nieuws', content: [] } })
    await publishEntry(admin(), 'pages', template.id, {})
    const post = await createEntry(admin(), 'posts', { data: { title: 'Open dag', slug: 'open-dag', date: '2026-10-01' } })
    await publishEntry(admin(), 'posts', post.id, {})

    const home = await createEntry(admin(), 'pages', { data: { title: 'Home', slug: '', content: [cta({ kind: 'entry', collection: 'posts', id: post.id, newTab: false })] } })
    await publishEntry(admin(), 'pages', home.id, {})
    expect((await getPublicPage(admin(), '')).links).toEqual({ [post.id]: '/nieuws/open-dag' })

    await expect(deleteEntry(admin(), 'posts', post.id)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('Page "Home"') })
  })

  it('refuses a link to an entry that is gone, or of a collection without addresses', async () => {
    const gone = '00000000-0000-4000-8000-000000000000'
    await expect(createEntry(admin(), 'pages', { data: { title: 'A', slug: 'a', content: [cta({ kind: 'entry', collection: 'pages', id: gone, newTab: false })] } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.content.0.props.primaryLink', message: 'The linked page no longer exists' }] })
    const form = await createEntry(admin(), 'forms', { data: { title: 'Contact' } })
    await expect(createEntry(admin(), 'pages', { data: { title: 'B', slug: 'b', content: [cta({ kind: 'entry', collection: 'forms', id: form.id, newTab: false })] } }))
      .rejects.toMatchObject({ code: 'VALIDATION', issues: [{ path: 'data.content.0.props.primaryLink', message: 'Entries of "forms" have no address to link to' }] })
  })

  it('moves links saved before into entry links (migration 0003)', async () => {
    const pageId = '11111111-1111-4111-8111-111111111111'
    await test.db.execute(sql.raw(`
      CREATE TABLE link_probe (link_kind text, link_page_id uuid, link_collection text, link_entry_id uuid, link_url text, content jsonb);
      INSERT INTO link_probe VALUES
        ('page', '${pageId}', NULL, NULL, NULL, '[{"type":"cta","props":{"primaryLink":{"kind":"page","pageId":"${pageId}","anchor":"team","newTab":true},"secondaryLink":{"kind":"url","url":"/x","newTab":false}}}]'),
        ('url', NULL, NULL, NULL, 'https://example.org', '{"kind":"page","note":"no pageId: not a link"}');
    `))
    const migration = readFileSync(new URL('../../../platform/db/migrations/0003_links_move_page_links_to_entries.sql', import.meta.url), 'utf8')
    for (const statement of migration.split('--> statement-breakpoint')) await test.db.execute(sql.raw(statement))
    const rows = (await test.db.execute(sql.raw('SELECT * FROM link_probe ORDER BY link_kind'))) as unknown as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({ link_kind: 'entry', link_collection: 'pages', link_entry_id: pageId })
    expect(rows[0]!.content).toEqual([{ type: 'cta', props: {
      primaryLink: { kind: 'entry', collection: 'pages', id: pageId, anchor: 'team', newTab: true },
      secondaryLink: { kind: 'url', url: '/x', newTab: false }
    } }])
    expect(rows[1]).toMatchObject({ link_kind: 'url', link_collection: null, link_url: 'https://example.org', content: { kind: 'page', note: 'no pageId: not a link' } })
  })
})
