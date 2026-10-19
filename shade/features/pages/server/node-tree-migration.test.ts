import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { eq, inArray, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { blockView, isNodeTree, toBlockTree, toNodeTree, validateBlocksValue, type BlockNode } from '../../../blocks'
import { englishText, everyBlock, hero, IMAGE, LINKED_PAGE, PDF, pluginBlock, withPluginBlock } from '../../../blocks/fixtures/stored-blocks'
import * as tables from '../../../exports/tables'
import { rollBackMigration, runMigrations } from '../../../platform/db/migrate'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../platform/db/testing'
import type { ServiceContext } from '../../../platform/context'
import { noopHooks } from '../../../platform/hooks'
import { registerCollectionActions, resetPermissions } from '../../../platform/permissions'
import { SYSTEM_ACTOR_ID } from '../../audit/server/audit'
import { listAiChanges } from '../../ai/server/ai-changes'
// Data blocks are checked against the data sources, as the API does (decision 0013).
import '../../data/server/sources'
import { createLocalStorage } from '../../media/server/storage'
import { builtinCollections, clearCollections, diffEntryData, getCollection, registerCollections } from '../../entries/shared'
import { getEntry, getEntryVersion, saveEntry } from '../../entries/server/collections'
import { getPublicPage } from '../../publishing/server/public'
import { createUser } from '../../users/server/users'
import { createPage, publishPage, saveDraft } from './pages'

/*
 * Migration 0006 (decision 0058): every stored block tree becomes a node tree, without loss. The rows are made as an
 * instance before the migration has them (the old block trees in `pages` and `pages_versions`, the other languages'
 * text by block id in the `_locales` tables), then the migration's own SQL runs on them, as `pnpm db:migrate` does: in
 * one transaction.
 */

const FOLDER = fileURLToPath(new URL('../../../platform/db/migrations', import.meta.url))
const TAG = '0006_pages_content_node_trees'
const MIGRATION = readFileSync(`${FOLDER}/${TAG}.sql`, 'utf8')
const statementsOf = (text: string) => text.split('--> statement-breakpoint').map(statement => statement.trim()).filter(Boolean)

type Db = TestDatabase['db']

async function migrate(db: Db, text = MIGRATION): Promise<void> {
  await db.transaction(async (tx) => {
    for (const statement of statementsOf(text)) await tx.execute(sql.raw(statement))
  })
}

/** The columns' defaults, as Postgres keeps them. */
async function contentDefaults(db: Db): Promise<string[]> {
  const rows = await db.execute<{ fallback: string }>(sql`SELECT column_default AS fallback FROM information_schema.columns WHERE table_name IN ('pages', 'pages_versions') AND column_name = 'content' ORDER BY table_name`)
  return rows.map(row => row.fallback)
}

/** Whether drizzle's history holds migration 0006. */
async function applied(db: Db): Promise<boolean> {
  const { entries } = JSON.parse(readFileSync(`${FOLDER}/meta/_journal.json`, 'utf8')) as { entries: { tag: string, when: number }[] }
  const when = entries.find(entry => entry.tag === TAG)!.when
  const rows = await db.execute(sql`SELECT 1 FROM "drizzle"."__drizzle_migrations" WHERE "created_at" = ${when}`)
  return rows.length > 0
}

/** Every stored `content` of pages and their versions, by table and id. */
async function storedContent(db: Db): Promise<Record<string, unknown>> {
  const pages = await db.select({ id: tables.pages.id, content: tables.pages.content }).from(tables.pages)
  const versions = await db.select({ id: tables.pagesVersions.id, content: tables.pagesVersions.content }).from(tables.pagesVersions)
  return Object.fromEntries([...pages.map(row => [`pages ${row.id}`, row.content]), ...versions.map(row => [`pages_versions ${row.id}`, row.content])])
}

/** The text of the other languages, as stored. */
async function storedLocales(db: Db): Promise<unknown[]> {
  const pages = await db.select().from(tables.pagesLocales).orderBy(tables.pagesLocales.id)
  const versions = await db.select().from(tables.pagesVersionsLocales).orderBy(tables.pagesVersionsLocales.id)
  return [...pages, ...versions]
}

/** Why a migration failed: Postgres's message, under the driver's "Failed query". */
async function failureOf(run: Promise<unknown>): Promise<string> {
  const error = await run.then(() => null, (caught: unknown) => caught)
  if (!error) throw new Error('The migration did not fail')
  const messages: string[] = []
  for (let at: unknown = error; at instanceof Error; at = at.cause) messages.push(at.message)
  return messages.join(' / ')
}

/** The block with `id` anywhere in a block tree. */
function blockIn(blocks: readonly BlockNode[], id: string): BlockNode | undefined {
  for (const block of blocks) {
    if (block.id === id) return block
    const inner = blockIn(block.children ?? [], id)
    if (inner) return inner
  }
  return undefined
}

describe.skipIf(!TEST_DATABASE_URL)('migration 0006: block trees become node trees', () => {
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
    await test.db.insert(tables.settings).values({
      id: 1,
      values: { siteName: 'De Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] } } as never
    })
    // What the fixtures refer to: an image, a PDF and a page they link to.
    await test.db.insert(tables.media).values([
      { id: IMAGE.mediaId, filename: 'brood.jpg', storageKey: 'brood.jpg', mime: 'image/jpeg', size: 1, width: 10, height: 10, alt: 'Brood' },
      { id: PDF.mediaId, filename: 'prijzen.pdf', storageKey: 'prijzen.pdf', mime: 'application/pdf', size: 1, width: 0, height: 0 }
    ])
    await test.db.insert(tables.pages).values({ id: LINKED_PAGE.id, title: 'Assortiment', slug: 'assortiment' })
  })
  afterEach(async () => {
    await test.drop()
  })

  function context(actor: ServiceContext['actor']): ServiceContext {
    return {
      db: test.db,
      actor,
      via: 'admin',
      storage: createLocalStorage({ root: '.', publicBaseUrl: 'https://cms.example.org/uploads' }),
      deploy: { request: () => {}, flush: async () => {} },
      hooks: noopHooks
    }
  }
  const admin = () => context({ id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' })

  /**
   * An instance as it was before the migration: a published page with every standard block and its English text, an
   * AI's change to it, and a page with a plugin's block; then every `content` turned back into the old block tree.
   */
  async function instanceBeforeMigration() {
    const ai = await createUser(admin(), { email: 'bot@example.com', name: 'Bot', role: 'ai' })
    const asAi = context({ id: ai.id, role: 'ai', name: ai.name })
    const page = await createPage(admin(), { title: 'Home', slug: '', content: [hero] })
    const full = await saveDraft(admin(), page.id, { content: everyBlock, baseVersionId: page.draft!.id })
    const english = await saveEntry(admin(), 'pages', page.id, { data: { title: 'Home', content: englishText }, baseVersionId: full.id, locale: 'en' })
    await publishPage(admin(), page.id, { versionId: english.meta.latestVersionId! })
    const changed = everyBlock.map(block => block.id === 'hero-1' ? { ...block, props: { ...block.props, headline: 'Bakkerij De Voorbeeld, sinds 1952' } } : block)
    const aiVersion = await saveDraft(asAi, page.id, { content: changed, baseVersionId: english.meta.latestVersionId, note: 'Sharper headline' })
    const other = await createPage(admin(), { title: 'Afspraak', slug: 'afspraak', content: [hero] })

    // Back to the old form: every stored tree as the block tree it was; the plugin's block only exists there.
    for (const row of await test.db.select().from(tables.pages)) {
      await test.db.update(tables.pages).set({ content: (row.id === other.id ? withPluginBlock : blockView(row.content)) as never }).where(eq(tables.pages.id, row.id))
    }
    for (const row of await test.db.select().from(tables.pagesVersions)) {
      await test.db.update(tables.pagesVersions).set({ content: (row.parentId === other.id ? withPluginBlock : blockView(row.content)) as never }).where(eq(tables.pagesVersions.id, row.id))
    }
    await test.db.execute(sql.raw(`ALTER TABLE "pages" ALTER COLUMN "content" SET DEFAULT '[]'::jsonb; ALTER TABLE "pages_versions" ALTER COLUMN "content" SET DEFAULT '[]'::jsonb`))
    return { page, full: { id: english.meta.latestVersionId! }, aiVersion, other }
  }

  it('converts every stored block tree, losslessly: the 17 blocks, nesting, data blocks, a plugin\'s block, every version and language', async () => {
    const { page, full, aiVersion, other } = await instanceBeforeMigration()
    // An older version holding a prop named `__proto__` (JSON can hold one; it stays the content's own key).
    const [oldest] = await test.db.select({ id: tables.pagesVersions.id }).from(tables.pagesVersions).where(eq(tables.pagesVersions.parentId, other.id)).limit(1)
    await test.db.execute(sql`UPDATE "pages_versions" SET "content" = ${'[{"id":"proto-1","type":"hero","props":{"__proto__":{"polluted":true},"headline":"Hi"}}]'}::jsonb WHERE "id" = ${oldest!.id}`)
    const before = await storedContent(test.db)
    const locales = await storedLocales(test.db)
    expect(Object.values(before).every(Array.isArray)).toBe(true)
    expect(before[`pages_versions ${full.id}`]).toEqual(everyBlock)
    expect(before[`pages ${other.id}`]).toEqual(withPluginBlock)
    const dutch = await getPublicPage(admin(), '')
    const english = await getPublicPage(admin(), '', 'en')

    await migrate(test.db)

    // Every value is a node tree, the one the conversion gives, and reads back as the block tree it was.
    const after = await storedContent(test.db)
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort())
    for (const [row, old] of Object.entries(before)) {
      expect(isNodeTree(after[row]), row).toBe(true)
      expect(after[row], row).toEqual(toNodeTree(old as BlockNode[]))
      expect(toBlockTree(after[row] as never), row).toEqual(old)
    }
    expect((after[`pages ${other.id}`] as { nodes: { slots: { children: { component: string }[] } }[] }).nodes[0]!.slots.children[0]!.component).toBe(pluginBlock.type)
    const proto = (after[`pages_versions ${oldest!.id}`] as { nodes: { props: Record<string, unknown> }[] }).nodes[0]!.props
    expect(Object.hasOwn(proto, '__proto__')).toBe(true)
    expect(proto['__proto__']).toEqual({ kind: 'literal', value: { polluted: true } })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    // The other languages' text is by block id, and stays as it was.
    expect(await storedLocales(test.db)).toEqual(locales)
    expect(locales.length).toBeGreaterThan(0)

    // The site reads exactly what it read before, in every language.
    expect(await getPublicPage(admin(), '')).toEqual(dutch)
    expect(await getPublicPage(admin(), '', 'en')).toEqual(english)
    expect(dutch.content).toEqual(everyBlock)
    const shown = english.content as BlockNode[]
    expect(blockIn(shown, 'hero-1')!.props).toMatchObject({ eyebrow: 'Welcome', headline: 'De Voorbeeld Bakery', image: IMAGE })
    expect((blockIn(shown, 'faq-1')!.props.items as { question: string }[]).map(item => item.question)).toEqual(['Wanneer zijn jullie open?', 'Do you have gluten-free?'])
    expect((blockIn(shown, 'cards-1')!.props.show as { label: string }[]).map(item => item.label)).toEqual(['Title', ''])
    expect(blockIn(shown, 'text-1')!.props.content).toEqual(englishText['text-1'].content)

    // A migrated value is what the gate gives: saving it unchanged makes no new version.
    const entry = await getEntry(admin(), 'pages', page.id)
    expect(validateBlocksValue(entry.data.content)).toEqual({ ok: true, tree: entry.data.content })
    expect((await saveEntry(admin(), 'pages', page.id, { data: entry.data, baseVersionId: entry.meta.latestVersionId })).meta.latestVersionId).toBe(entry.meta.latestVersionId)

    // Reviews and AI changes read the converted versions: the AI's change is the hero's headline, nothing else.
    expect((await listAiChanges(admin(), { pendingOnly: true })).items.map(item => item.versionId)).toEqual([aiVersion.id])
    const previous = await getEntryVersion(admin(), 'pages', page.id, full.id)
    const proposed = await getEntryVersion(admin(), 'pages', page.id, aiVersion.id)
    expect(diffEntryData(getCollection('pages')!.fields, previous.data, proposed.data)).toEqual([
      { kind: 'blocks', path: ['content'], labels: ['Content'], changes: [{ kind: 'changed', block: expect.objectContaining({ id: 'hero-1' }), props: ['headline'], variant: false }] }
    ])

    // Run again, it changes nothing.
    await migrate(test.db)
    expect(await storedContent(test.db)).toEqual(after)
  })

  it('stops, changing nothing, when a stored value is not a block tree', async () => {
    await instanceBeforeMigration()
    const [first] = await test.db.select({ id: tables.pagesVersions.id }).from(tables.pagesVersions).limit(1)
    await test.db.update(tables.pagesVersions).set({ content: [{ ...hero, html: '<script>alert(1)</script>' }] as never }).where(eq(tables.pagesVersions.id, first!.id))
    const before = await storedContent(test.db)
    expect(await failureOf(migrate(test.db))).toMatch(/Migration 0006: block hero-1 has a key no block has: html/)
    expect(await storedContent(test.db)).toEqual(before)

    await test.db.update(tables.pagesVersions).set({ content: ['not a block'] as never }).where(eq(tables.pagesVersions.id, first!.id))
    expect(await failureOf(migrate(test.db))).toMatch(/Migration 0006: a stored block is not an object/)
  })

  it('stops, changing nothing, when a value does not read back as it was stored', async () => {
    await instanceBeforeMigration()
    const before = await storedContent(test.db)
    // A conversion that loses something (here: the read-back gives every block its id as its type).
    const lossy = MIGRATION.replace(`'type', node->'component',`, `'type', node->'id',`)
    expect(lossy).not.toBe(MIGRATION)
    expect(await failureOf(migrate(test.db, lossy))).toMatch(/does not read back as the block tree it stored; nothing was changed/)
    expect(await storedContent(test.db)).toEqual(before)
  })

  it('never lets a tree stored past the gate reach the site with more than blocks, nor be saved again', async () => {
    const page = await createPage(admin(), { title: 'Home', slug: '', content: [hero] })
    await publishPage(admin(), page.id, {})
    // Written straight into the database, as nothing in SHADE writes it: a script, an embed, a bound prop, a prototype key.
    const smuggled = JSON.parse(JSON.stringify({
      version: 2,
      nodes: [
        { id: 'script', type: 'element', tag: 'script', children: [{ id: 't', type: 'text', value: { kind: 'literal', value: { nl: 'alert(1)' } } }] },
        { id: 'raw', type: 'embed', html: '<img src=x onerror=alert(1)>' },
        { ...toNodeTree([hero]).nodes[0], props: { ...(toNodeTree([hero]).nodes[0] as { props: object }).props, subheadline: { kind: 'binding', expression: { type: 'path', root: 'visitor', keys: ['email'] } } } }
      ]
    }).replace('"eyebrow"', '"__proto__"'))
    const versionIds = (await test.db.select({ id: tables.pagesVersions.id }).from(tables.pagesVersions).where(eq(tables.pagesVersions.parentId, page.id))).map(row => row.id)
    await test.db.update(tables.pagesVersions).set({ content: smuggled }).where(inArray(tables.pagesVersions.id, versionIds))
    await test.db.update(tables.pages).set({ content: smuggled }).where(eq(tables.pages.id, page.id))

    const live = await getPublicPage(admin(), '')
    expect((live.content as BlockNode[]).map(block => [block.id, block.type])).toEqual([['hero-1', 'hero']])
    expect(Object.keys((live.content as BlockNode[])[0]!.props)).not.toContain('subheadline')
    // The prototype key is the content's own, harmless key: no object's prototype changed.
    const props = (live.content as BlockNode[])[0]!.props
    expect(Object.hasOwn(props, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(props)).toBe(Object.prototype)

    const entry = await getEntry(admin(), 'pages', page.id)
    await expect(saveEntry(admin(), 'pages', page.id, { data: entry.data, baseVersionId: entry.meta.latestVersionId })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(saveEntry(admin(), 'pages', page.id, { data: { ...entry.data, content: { ...smuggled, nodes: smuggled.nodes.slice(0, 2) } }, baseVersionId: entry.meta.latestVersionId })).rejects.toMatchObject({
      code: 'VALIDATION',
      issues: [{ path: 'data.content.1.html', message: 'An embed cannot contain event handler attributes (on…)' }]
    })
  })

  it('stops, changing nothing, on a stored value that is neither a block tree nor a node tree', async () => {
    await instanceBeforeMigration()
    const [first] = await test.db.select({ id: tables.pagesVersions.id }).from(tables.pagesVersions).limit(1)
    for (const value of ['null', '{"foo":1}', '"x"', '{"version":2}']) {
      await test.db.execute(sql`UPDATE "pages_versions" SET "content" = ${value}::jsonb WHERE "id" = ${first!.id}`)
      const before = await storedContent(test.db)
      expect(await failureOf(migrate(test.db)), value).toContain(`Migration 0006: pages_versions ${first!.id} is not a block tree`)
      expect(await storedContent(test.db), value).toEqual(before)
    }
  })

  it('keeps pages readable while it converts, and keeps no copy of the content', async () => {
    await instanceBeforeMigration()
    const statements = statementsOf(MIGRATION)
    // The statements that lock the tables against reads (or copy them) come last, just before the commit.
    const locking = statements.flatMap((statement, index) => /^\s*(ALTER|LOCK|CREATE TABLE|DROP TABLE|TRUNCATE)\b/im.test(statement.replace(/^--.*$/gm, '')) ? [index] : [])
    expect(locking).toEqual([statements.length - 2, statements.length - 1])
    const countTables = (db: Db | Parameters<Parameters<Db['transaction']>[0]>[0]) => db.execute<{ count: number }>(sql`SELECT count(*)::int AS count FROM pg_class WHERE relkind = 'r'`)
    const tablesBefore = await countTables(test.db)

    await test.db.transaction(async (tx) => {
      for (const statement of statements.slice(0, -2)) await tx.execute(sql.raw(statement))
      // Every row is converted, uncommitted: another connection still reads every page, without waiting.
      const pages = await test.db.transaction(async (other) => {
        await other.execute(sql`SET LOCAL lock_timeout = '1s'`)
        await other.execute(sql`SET LOCAL statement_timeout = '2s'`)
        return other.select({ content: tables.pages.content }).from(tables.pages)
      })
      expect(pages.length).toBeGreaterThan(0)
      expect(pages.every(row => Array.isArray(row.content))).toBe(true)
      // No table holds a copy of the old values (storage would double until the commit).
      expect(await countTables(tx)).toEqual(tablesBefore)
      for (const statement of statements.slice(-2)) await tx.execute(sql.raw(statement))
    })
    expect(Object.values(await storedContent(test.db)).every(isNodeTree)).toBe(true)
  })

  it('rolls back without loss: every row gets its block tree back, the previous image\'s writes stay, and the next update applies it again', async () => {
    const { other } = await instanceBeforeMigration()
    const before = await storedContent(test.db)
    await migrate(test.db)
    expect(await applied(test.db)).toBe(true)
    const migrated = await storedContent(test.db)

    // An instance of the previous image, still running during the switch, saved a page as a block tree.
    await test.db.update(tables.pages).set({ content: [hero] as never }).where(eq(tables.pages.id, other.id))

    await rollBackMigration(test.db, FOLDER, TAG)
    expect(await storedContent(test.db)).toEqual({ ...before, [`pages ${other.id}`]: [hero] })
    expect(await contentDefaults(test.db)).toEqual([`'[]'::jsonb`, `'[]'::jsonb`])
    expect(await applied(test.db)).toBe(false)
    expect(await test.db.execute(sql`SELECT proname FROM pg_proc WHERE proname LIKE 'shade_0006%'`)).toEqual([])

    // The next update applies 0006 again, through drizzle, as the API does on start.
    await runMigrations(test.db, FOLDER)
    expect(await applied(test.db)).toBe(true)
    expect(await storedContent(test.db)).toEqual({ ...migrated, [`pages ${other.id}`]: toNodeTree([hero]) })
    expect(await contentDefaults(test.db)).toEqual([`'{"nodes": [], "version": 2}'::jsonb`, `'{"nodes": [], "version": 2}'::jsonb`])
  })

  it('refuses to roll back what it would lose, or out of order, changing nothing', async () => {
    const page = await createPage(admin(), { title: 'Home', slug: '', content: [hero] })
    const node = toNodeTree([hero]).nodes[0] as unknown as Record<string, unknown>
    const refused: [unknown, RegExp][] = [
      [{ version: 2, nodes: [{ id: 'e', type: 'embed', html: '<p>Hi</p>' }] }, /node e has html/],
      [{ version: 2, nodes: [{ ...node, props: { headline: { kind: 'binding', expression: { type: 'literal', value: 'x' } } } }] }, /has a property that is not a literal value/],
      [{ version: 2, nodes: [{ ...node, slots: { aside: [] } }] }, /is not a block/],
      [{ version: 2, nodes: [{ ...node, classes: ['x'] }] }, /has classes/],
      [{ version: 3, nodes: [] }, /is not a node tree of version 2/],
      [{ foo: 1 }, /is not a node tree of version 2/]
    ]
    for (const [content, message] of refused) {
      await test.db.update(tables.pages).set({ content: content as never }).where(eq(tables.pages.id, page.id))
      const stored = await storedContent(test.db)
      expect(await failureOf(rollBackMigration(test.db, FOLDER, TAG))).toMatch(message)
      expect(await storedContent(test.db)).toEqual(stored)
      expect(await applied(test.db)).toBe(true)
    }
    await test.db.update(tables.pages).set({ content: toNodeTree([hero]) as never }).where(eq(tables.pages.id, page.id))

    await expect(rollBackMigration(test.db, FOLDER, '0005_errors_error_log_reported')).rejects.toThrow(/has no rollback script/)
    // A later migration is applied: that one is rolled back first.
    await test.db.execute(sql`INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ('later', 9999999999999)`)
    await expect(rollBackMigration(test.db, FOLDER, TAG)).rejects.toThrow(/is not the last applied/)
    await test.db.execute(sql`DELETE FROM "drizzle"."__drizzle_migrations" WHERE "hash" = 'later'`)
    await rollBackMigration(test.db, FOLDER, TAG)
    await expect(rollBackMigration(test.db, FOLDER, TAG)).rejects.toThrow(/is not applied/)
  })
})
