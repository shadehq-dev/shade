import '../../../../../exports/register-modules.ts'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isNull } from 'drizzle-orm'
import sharp from 'sharp'

import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { createVault } from '../../../../../kernel/vault.ts'
import { log } from '../../../../../kernel/log.ts'
import { trace } from '../../../../../kernel/trace.ts'
import { listAudit } from '../../../../../modules/audit/audit/server/audit.ts'
import { createEntry, entryIdsPage, getEntry, getSingleton, publishEntry, saveEntry, trashedEntries } from '../../../../../modules/content/entries/server/index.ts'
import { createLocalFiles } from '../../../../../modules/media/media/server/files/index.ts'
import { listMedia, updateMedia, uploadMedia } from '../../../../../modules/media/media/server/media.ts'
import { updateSettings } from '../../../../../modules/settings/settings/server/index.ts'
import { startContentExport } from '../../../../../features/instance-export/server/content.ts'
import { importSampleContent } from '../../../../../modules/packages/packages/server/sample.ts'
import { updateModuleSettings } from '../../../../../modules/packages/packages/server/modules.ts'
import { removeSampleContent, sampleContentState } from '../../../../../features/instance-export/server/sample.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import { samplePath } from '../../../../../modules/packages/packages/shared/flavour.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { read, untar } from '../../../../testing/instance-export.ts'
import { loadEntryProbe, MENU, NOTES, PAGES, resetEntryProbe } from '../../../../testing/fixtures/modules/entry-probe/testing.ts'
import { entityActionsOf, registerEntityExport, validateEntities } from '../../../../../kernel/entities/index.ts'
import { registerActions } from '../../../../../kernel/permissions.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { recordService, registerEntityService, unregisterEntityServices } from '../../../../../modules/content/entries/server/entities.ts'
import { moduleData } from '../../../../../kernel/data/module-data.ts'
import { widgetsEntity, widgetsTable, widgetsExportAccess, CREATE_WIDGETS_TABLE } from '../../../../testing/fixtures/entities.ts'
import { asTestContext } from '../../../../../test/testing/context.ts'

registerEntityExport(widgetsEntity, widgetsTable, widgetsExportAccess)
registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))

/*
 * A flavour's sample content (batch RS6f), against a local mirror: the signed index's website manifest offers sample
 * content, the signed `sample/website.json` holds a content export's files whole (a release key's signature, `kind:
 * 'sample'`), and importing it goes through the instance import's path, listing every imported row in `sample_items`.
 * "Remove sample content" then deletes exactly those rows — the entries and the media to the trash, the entity row
 * through its record service — and leaves the instance as bare; the audit trail of an edit the owner made to a sample
 * page stays. A sample file signed by an operator's key, one for another flavour, or a flavour whose manifest offers
 * none is refused before anything is written.
 */

// The test release key (the release job's stand-in) and an operator's key, which signs packages only.
const main = generateModuleKeys()
const operator = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

const manifest = {
  id: 'website',
  title: { en: 'A website' },
  language: 'en',
  starter: 'owner',
  sampleContent: true,
  modules: ['search'],
  packages: []
}
const indexFile = (flavours: unknown[] = [manifest]) => signModuleFile({
  kind: 'index',
  sequence: 7,
  date: '2026-12-16',
  packages: [],
  flavours
}, main.privateKeyPem, 'main')

/** The sample file: the export's files whole — the text files as their text, a media original as base64. */
const sampleFileOf = (files: Map<string, Buffer>, signer: { privateKeyPem: string, id: string } = { privateKeyPem: main.privateKeyPem, id: 'main' }) => {
  const bundle: Record<string, { text: string } | { base64: string }> = {}
  for (const [path, bytes] of files) bundle[path] = path.startsWith('media/files/') ? { base64: bytes.toString('base64') } : { text: bytes.toString('utf8') }
  return signModuleFile({ kind: 'sample', id: 'website', sequence: 3, date: '2026-12-16', files: bundle }, signer.privateKeyPem, signer.id)
}

/** A local mirror holding the signed index and sample file at the fixed paths. */
async function mirror(sample: unknown, flavours?: unknown[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-sample-'))
  await mkdir(join(dir, 'sample'))
  await writeFile(join(dir, 'index.json'), JSON.stringify(indexFile(flavours)))
  await writeFile(join(dir, samplePath('website')), JSON.stringify(sample))
  return dir
}

describe('the sample content per flavour (batch RS6f)', () => {
  let source: TestDatabase
  let target: TestDatabase
  let sourceRoot: string
  let targetRoot: string
  const vault = createVault('v'.repeat(32))
  // The fixture's settings part, so its publish check can ask for them.
  const PROBE_SETTINGS = { settings: { fields: [{ kind: 'text', name: 'region', label: 'Region' }, { kind: 'text', name: 'apiKey', label: 'API key' }], secrets: ['apiKey'] } } as const

  // The admin team member the widget's `own` condition needs as its owner (and the audit log wants a member for).
  const ADMIN_ID = '00000000-0000-4000-8000-0000000000aa'
  const context = (db: TestDatabase, root: string): ServiceContext => asTestContext({
    db: db.db,
    log,
    trace,
    actor: { id: ADMIN_ID, role: 'admin', name: 'Admin' },
    via: 'admin',
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    vault,
    adminUrl: 'https://admin.example.com',
    releaseKeys
  })
  // The export of the source is made as the console does it; the import and removal on the target come through the API.
  // Derived, not spread: the ports stay registered for the context they were registered for (RS10f).
  const fromSource = () => Object.create(context(source, sourceRoot), { via: { value: 'cli' as const, enumerable: true } }) as ServiceContext
  const intoTarget = () => context(target, targetRoot)

  beforeEach(async () => {
    source = await createTestDatabase()
    target = await createTestDatabase()
    sourceRoot = await mkdtemp(join(tmpdir(), 'shade-sample-from-'))
    targetRoot = await mkdtemp(join(tmpdir(), 'shade-sample-to-'))
    await loadEntryProbe(source, { extend: PROBE_SETTINGS as never })
    await loadEntryProbe(target, { extend: PROBE_SETTINGS as never })
    // The test entity's actions, so the admin's actor holds its delete (loadEntryProbe resets the permissions).
    validateEntities([widgetsEntity])
    registerActions('test-entities', entityActionsOf([widgetsEntity]) as never, { editor: [] } as never)
    // The test entity's module must be switched on for its actions to be held.
    setInstalledModuleSwitch(['entry-probe', 'test-entities'], ['entry-probe', 'test-entities'])
    await source.owner.execute(CREATE_WIDGETS_TABLE)
    await target.owner.execute(CREATE_WIDGETS_TABLE)
    for (const test of [source, target]) {
      await test.owner.insert(tables.teamMembers).values({ id: ADMIN_ID, email: 'admin@voorbeeld.nl', name: 'Admin', role: 'admin' }).onConflictDoNothing()
    }
  })
  afterEach(async () => {
    await source.drop()
    await target.drop()
    await rm(sourceRoot, { recursive: true, force: true })
    await rm(targetRoot, { recursive: true, force: true })
  })
  afterAll(() => {
    resetEntryProbe()
    unregisterEntityServices()
  })

  /** Sample content of the website flavour on the source: a picture, a published page, a note, the menu, a widget. */
  async function seed(): Promise<Map<string, Buffer>> {
    const ctx = fromSource()
    await updateSettings(ctx, { siteName: 'Voorbeeld', siteUrl: 'https://www.voorbeeld.nl', languages: { default: 'nl', others: [{ code: 'en', visible: true }] } })
    // The fixture's publish check asks for its module's settings.
    await updateModuleSettings(ctx, 'entry-probe', { values: { region: 'eu', apiKey: 'probe-key' } })
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(ctx, { filename: 'voorbeeld.png', data: picture })
    // A published page's image needs its alt text.
    await updateMedia(ctx, media.id, { alt: 'Een voorbeeld' })
    const page = await createEntry(ctx, PAGES, { data: { title: 'Over ons', slug: 'over-ons', seo: { image: { mediaId: media.id } } } })
    await publishEntry(ctx, PAGES, page.id, {})
    await createEntry(ctx, NOTES, { data: { title: 'Notitie', rank: 3, page: page.id } })
    await saveEntry(ctx, MENU, '1', { data: { items: [{ label: 'Over ons', link: { kind: 'entry', collection: PAGES, id: page.id } }], align: 'left' }, baseVersionId: null })
    await source.owner.insert(widgetsTable).values({ title: 'Enquete', amount: 4, published: false, kind: 'b', ownerId: ADMIN_ID, seoHeading: 'SEO kop' })
    return untar(await read((await startContentExport(ctx)).body))
  }

  it('imports the signed sample file through the import path, then removes exactly its rows in one action', async () => {
    const exported = await seed()
    const dir = await mirror(sampleFileOf(exported))
    try {
      // The import: every row listed in sample_items, the entries and media in place.
      const report = await importSampleContent(intoTarget(), { flavour: 'website' }, { catalogue: dir })
      expect(report).toMatchObject({ flavour: 'website', signedBy: 'main', sequence: 3 })
      expect(report.imported.sample).toEqual({ flavour: 'website', items: 5 })
      const marks = await target.owner.select().from(tables.sampleItems)
      expect(marks.map(row => [row.module, row.table]).sort()).toEqual([
        ['entry-probe', 'entry_probe_menu'], ['entry-probe', 'entry_probe_notes'], ['entry-probe', 'entry_probe_pages'],
        ['media', 'media'], ['test-entities', 'test_entity_widgets']
      ].sort())
      expect((await getEntry(intoTarget(), PAGES, marks.find(row => row.table === 'entry_probe_pages')!.rowId)).data).toMatchObject({ title: 'Over ons' })
      expect((await listMedia(intoTarget(), {})).total).toBe(1)
      expect((await target.owner.select().from(widgetsTable)).length).toBe(1)
      const audited = (await listAudit(intoTarget(), { action: 'packages.sample' })).items
      expect(audited.length).toBe(1)
      expect(audited[0]).toMatchObject({ meta: { flavour: 'website', signedBy: 'main' } })

      // The owner edits a sample page: its audit entry is on the log.
      const pageId = marks.find(row => row.table === 'entry_probe_pages')!.rowId
      const current = await getEntry(intoTarget(), PAGES, pageId)
      await saveEntry(intoTarget(), PAGES, pageId, { data: { ...current.data, title: 'Over ons (aangepast)' }, baseVersionId: current.meta.latestVersionId })
      const beforeRemoval = (await listAudit(intoTarget(), {})).items
      const editAudit = beforeRemoval.filter(entry => entry.id !== audited[0]!.id)
      expect(editAudit.length).toBeGreaterThan(0)

      // One action removes exactly the sample rows: the page and the media to the trash, the widget through its service.
      const removal = await removeSampleContent(intoTarget())
      expect(removal).toMatchObject({ removed: 5, alreadyGone: 0, flavours: ['website'] })
      expect(await target.owner.select().from(tables.sampleItems)).toEqual([])
      expect((await sampleContentState(intoTarget())).total).toBe(0)
      // The page and the note are in the trash; the menu is a singleton (it cannot be trashed), so its sample
      // content was cleared through its own service and published empty.
      const trashed = await trashedEntries(intoTarget(), [PAGES, NOTES, MENU], 10)
      expect(trashed.total).toBe(2)
      expect((await getSingleton(intoTarget(), MENU)).data).toMatchObject({ items: [] })
      await expect(getEntry(intoTarget(), PAGES, pageId)).rejects.toThrow()
      expect((await listMedia(intoTarget(), {})).total).toBe(0)
      const liveWidgets = await target.owner.select().from(widgetsTable).where(isNull(widgetsTable.deletedAt))
      expect(liveWidgets).toEqual([])
      // The instance is bare again: no entries left in the non-singleton collections (the menu's row stays, cleared).
      for (const slug of [PAGES, NOTES, 'entry-probe-posts', 'entry-probe-cards']) {
        expect(await entryIdsPage(intoTarget(), slug, null, 10)).toEqual([])
      }
      // The edit's audit trail is kept: every entry on the log before the removal is still there, beside the removal's own.
      const afterRemoval = (await listAudit(intoTarget(), {})).items
      for (const entry of beforeRemoval) expect(afterRemoval.some(row => row.id === entry.id)).toBe(true)
      expect(afterRemoval.some(entry => entry.action === 'packages.remove-sample')).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('refuses a sample file an operator key signed, one for another flavour, a flavour with none, and bare', async () => {
    const exported = await seed()
    const ctx = intoTarget()
    // An operator's key signs it: only a release key's signature reads sample content.
    const dir = await mirror(sampleFileOf(exported, { privateKeyPem: operator.privateKeyPem, id: 'operator' }))
    try {
      await expect(importSampleContent(ctx, { flavour: 'website' }, { catalogue: dir })).rejects.toThrow(/not signed by a release key/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    // Signed by the release key, but for another flavour.
    const other = await mirror({ ...sampleFileOf(exported), id: 'shop' })
    try {
      await expect(importSampleContent(ctx, { flavour: 'website' }, { catalogue: other })).rejects.toThrow(/not valid|not signed/)
    } finally {
      await rm(other, { recursive: true, force: true })
    }
    // The manifest offers no sample content.
    const none = await mirror(sampleFileOf(exported), [{ ...manifest, sampleContent: false }])
    try {
      await expect(importSampleContent(ctx, { flavour: 'website' }, { catalogue: none })).rejects.toThrow(/no sample content/)
    } finally {
      await rm(none, { recursive: true, force: true })
    }
    // The bare flavour has none and fetches nothing.
    await expect(importSampleContent(ctx, { flavour: 'bare' }, { catalogue: '/no/such/folder' })).rejects.toThrow(/no sample content/)
    // Nothing was written.
    expect(await target.owner.select().from(tables.sampleItems)).toEqual([])
  })
})
