import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { readTarHeader, TAR_BLOCK } from '../../../../kernel/tar.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import '../../../../features/email/server/email.ts'
import '../../../../features/payments/server/payments.ts'
import { getUserAccountSettings, updateUserAccountSettings } from '../../../../features/users/server/users.ts'
import { createEntry, getEntry, getSingleton, publishEntry, saveEntry } from '../../../../features/entries/server/index.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { updateMedia, uploadMedia } from '../../../../features/media/server/media.ts'
import { updatePluginSettings } from '../../../../features/plugin-manager/server/plugins.ts'
import { writeProviderSettings } from '../../../../features/providers/server/settings.ts'
import { updateEmailTemplate } from '../../../../features/email/server/templates.ts'
import { readSiteSettings, updateSettings } from '../../../../features/settings/server/index.ts'
import { startContentExport } from '../../../../features/instance-export/server/content.ts'
import { importContent, type ContentImportSource } from '../../../../features/instance-export/server/import.ts'
import { loadEntryProbe, MENU, PAGES, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'

/*
 * Loading a content export (decision 0003 point 11.12): an export of one instance loaded into an empty other gives the
 * same entries (ids, status, drafts, every language, relations, the singleton), media and settings, which an export of
 * the second shows; a file whose bytes differ from its manifest, an instance that is not empty, an instance's export
 * and any caller but an admin at the console are refused before anything is written.
 */

const NOTES = 'entry-probe-notes'
const SMTP_SECRET = 'smtp-password-that-must-stay-home'
const INVITE_BODY = 'Hoi {name},\n\nKlik: {link}'

function untar(tar: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  for (let at = 0; at + TAR_BLOCK <= tar.length;) {
    const header = readTarHeader(tar.subarray(at, at + TAR_BLOCK))
    if (!header) break
    at += TAR_BLOCK
    files.set(header.name, tar.subarray(at, at + header.size))
    at += Math.ceil(header.size / TAR_BLOCK) * TAR_BLOCK
  }
  return files
}

const read = async (body: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const chunk of body) parts.push(Buffer.from(chunk))
  return Buffer.concat(parts)
}

const sourceOf = (files: Map<string, Buffer>): ContentImportSource => ({
  paths: [...files.keys()],
  size: name => files.get(name)!.length,
  read: async name => new Uint8Array(files.get(name)!)
})

/** An entry line without the ids of list items, which every version gets anew. */
function withoutItemIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(item => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(withoutItemIds(item) as object).filter(([key]) => key !== 'id')) : withoutItemIds(item)))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutItemIds(item)]))
  return value
}
const linesOf = (file: Buffer | undefined) => (file?.toString('utf8') ?? '').split('\n').filter(Boolean).map(line => withoutItemIds(JSON.parse(line)))

describe.skipIf(!TEST_DATABASE_URL)('importing a content export (decision 0003 point 11.12)', () => {
  let source: TestDatabase
  let target: TestDatabase
  let sourceRoot: string
  let targetRoot: string
  const vault = createVault('v'.repeat(32))
  const PROBE_SETTINGS = { settings: { fields: [{ kind: 'text', name: 'region', label: 'Region' }, { kind: 'text', name: 'apiKey', label: 'API key' }], secrets: ['apiKey'] } } as const

  const context = (db: TestDatabase, root: string, via: ServiceContext['via'] = 'cli', role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: db.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via,
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    vault,
    adminUrl: 'https://admin.example.com'
  })
  const fromSource = () => context(source, sourceRoot)
  const intoTarget = () => context(target, targetRoot)
  const exportOf = async (ctx: ServiceContext) => untar(await read((await startContentExport(ctx)).body))

  beforeEach(async () => {
    source = await createTestDatabase()
    target = await createTestDatabase()
    sourceRoot = await mkdtemp(path.join(tmpdir(), 'shade-import-from-'))
    targetRoot = await mkdtemp(path.join(tmpdir(), 'shade-import-to-'))
    // The fixture's collections and their tables on both databases, with settings of its own (one secret).
    await loadEntryProbe(target.db, { extend: PROBE_SETTINGS as never })
    await loadEntryProbe(source.db, { extend: PROBE_SETTINGS as never })
  })
  afterEach(async () => {
    await source.drop()
    await target.drop()
    await rm(sourceRoot, { recursive: true, force: true })
    await rm(targetRoot, { recursive: true, force: true })
  })
  afterAll(() => resetEntryProbe())

  /** Content of every kind on the source: two languages, a picture, a published page with a draft, a note related to it, the menu. */
  async function seed() {
    const ctx = fromSource()
    await updateSettings(ctx, { siteName: 'Voorbeeld', siteUrl: 'https://www.example.org', languages: { default: 'nl', others: [{ code: 'en', visible: true }] } })
    await source.db.transaction(tx => writeProviderSettings(tx, ctx, 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: SMTP_SECRET }))
    await updatePluginSettings(ctx, 'entry-probe', { values: { region: 'eu', apiKey: 'probe-key-that-stays-home' } })
    await updateEmailTemplate(ctx, 'team.invite', 'nl', { subject: 'Welkom bij {siteName}', body: INVITE_BODY })
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(ctx, { filename: 'voorbeeld.png', data: picture })
    await updateMedia(ctx, media.id, { alt: 'Een voorbeeld', translations: { en: { alt: 'An example' } } })
    const page = await createEntry(ctx, PAGES, { data: { title: 'Over ons', slug: 'over-ons', seo: { image: { mediaId: media.id } } } })
    const published = await publishEntry(ctx, PAGES, page.id, {})
    const translated = await saveEntry(ctx, PAGES, page.id, { data: { title: 'About us' }, locale: 'en', baseVersionId: published.meta.latestVersionId })
    await saveEntry(ctx, PAGES, page.id, { data: { title: 'Over ons (nieuw)', slug: 'over-ons', seo: { image: { mediaId: media.id } } }, baseVersionId: translated.meta.latestVersionId })
    const draftOnly = await createEntry(ctx, PAGES, { data: { title: 'Concept', slug: 'concept' } })
    const note = await createEntry(ctx, NOTES, { data: { title: 'Notitie', rank: 3, page: page.id } })
    await saveEntry(ctx, MENU, '1', { data: { items: [{ label: 'Over ons', link: { kind: 'entry', collection: PAGES, id: page.id } }], align: 'left' }, baseVersionId: null })
    return { page, draftOnly, note, media }
  }

  it('gives the same entries, media and settings, with relations, drafts, languages and the singleton', async () => {
    const { page, draftOnly, note, media } = await seed()
    const exported = await exportOf(fromSource())

    const result = await importContent(intoTarget(), sourceOf(exported))
    // The fixture is on in memory only, not in the plugins table: the export says it was off.
    expect(result).toMatchObject({ entries: 4, media: 1, settingsLeft: [], pluginsOn: [] })
    const [audited] = (await listAudit(intoTarget(), { action: 'instance.import' })).items
    expect(audited).toMatchObject({ meta: { entries: 4, media: 1, from: 'https://admin.example.com' } })

    // An export of the second instance holds what the first one's did.
    const again = await exportOf(intoTarget())
    for (const [name, file] of exported) {
      if (name.endsWith('.ndjson') && name.startsWith('collections/')) expect(linesOf(again.get(name)), name).toEqual(linesOf(file))
    }
    for (const name of ['media/media.ndjson', 'plugins/entry-probe/settings.json']) expect(again.get(name)!.toString('utf8'), name).toBe(exported.get(name)!.toString('utf8'))
    // The settings, with the emails' wording but for when it was saved.
    const settingsOf = (files: Map<string, Buffer>) => {
      const settings = JSON.parse(files.get('settings.json')!.toString('utf8')) as { emailTemplates: { updatedAt?: string }[] }
      return { ...settings, emailTemplates: settings.emailTemplates.map(({ updatedAt: _, ...template }) => template) }
    }
    expect(settingsOf(again)).toEqual(settingsOf(exported))
    expect(settingsOf(exported).emailTemplates).toEqual([{ template: 'team.invite', language: 'nl', subject: 'Welkom bij {siteName}', body: INVITE_BODY }])
    expect(again.has(`media/files/${media.id}/voorbeeld.png`)).toBe(true)

    // As the services read it: status, the draft beside what is live, the other language, the relation, the menu.
    const imported = await getEntry(intoTarget(), PAGES, page.id)
    expect(imported).toMatchObject({ data: { title: 'Over ons (nieuw)' }, meta: { status: 'published', hasUnpublishedChanges: true } })
    expect((await getEntry(intoTarget(), PAGES, page.id, { locale: 'en' })).data).toMatchObject({ title: 'About us' })
    expect((await getEntry(intoTarget(), PAGES, draftOnly.id)).meta).toMatchObject({ status: 'draft' })
    expect((await getEntry(intoTarget(), NOTES, note.id)).data).toMatchObject({ page: page.id, rank: 3 })
    expect((await getSingleton(intoTarget(), MENU)).data).toMatchObject({ items: [{ label: 'Over ons', link: { kind: 'entry', id: page.id } }] })
    expect(await readSiteSettings(target.db)).toMatchObject({ siteName: 'Voorbeeld', siteUrl: 'https://www.example.org' })
  })

  it('leaves settings their own service refuses as they are, and says so', async () => {
    await seed()
    // User accounts need email that works. Through Brevo it needs its API key, which stays home: here email is not set up.
    await source.db.transaction(tx => writeProviderSettings(tx, fromSource(), 'email', { driver: 'brevo', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: '', port: 587, secure: false, username: '' } }, { brevoApiKey: 'brevo-key-that-stays-home' }))
    await updateUserAccountSettings(fromSource(), { enabled: true })
    const result = await importContent(intoTarget(), sourceOf(await exportOf(fromSource())))
    expect(result.settingsLeft).toEqual([expect.stringMatching(/^user-accounts: /)])
    expect((await getUserAccountSettings(intoTarget())).enabled).toBe(false)
  })

  it('refuses a file that differs from its manifest, or holds more, before anything is written', async () => {
    await seed()
    const exported = await exportOf(fromSource())
    const changed = new Map(exported)
    const note = Buffer.from(changed.get(`collections/${NOTES}.ndjson`)!)
    note[note.indexOf('Notitie')] = 'm'.charCodeAt(0)
    changed.set(`collections/${NOTES}.ndjson`, note)
    await expect(importContent(intoTarget(), sourceOf(changed))).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/SHA-256/) })
    const extra = new Map(exported).set('users.ndjson', Buffer.from('{"email":"x@example.org"}\n'))
    await expect(importContent(intoTarget(), sourceOf(extra))).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/does not list: users.ndjson/) })
    const instance = new Map(exported).set('manifest.json', Buffer.from(exported.get('manifest.json')!.toString('utf8').replace('"scope": "content"', '"scope": "instance"')))
    await expect(importContent(intoTarget(), sourceOf(instance))).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/scope "content"/) })
    expect((await listAudit(intoTarget(), { action: 'instance.import' })).items).toEqual([])
  })

  it('loads into an empty instance only, from the console only, as an admin', async () => {
    await seed()
    const exported = await exportOf(fromSource())
    await expect(importContent(context(target, targetRoot, 'admin'), sourceOf(exported))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(importContent(context(target, targetRoot, 'cli', 'editor'), sourceOf(exported))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await importContent(intoTarget(), sourceOf(exported))
    await expect(importContent(intoTarget(), sourceOf(exported))).rejects.toMatchObject({ code: 'CONFLICT' })
  })
})
