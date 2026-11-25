import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { readTarHeader, TAR_BLOCK } from '../../../../kernel/tar.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import '../../../../features/email/server/email.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../features/entries/server/index.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { uploadMedia } from '../../../../features/media/server/media.ts'
import { writeProviderSettings } from '../../../../features/providers/server/settings.ts'
import { createApiToken, createTeamMember } from '../../../../features/team/server/team.ts'
import type { InstanceExportManifest } from '../../../../features/instance-export/shared/instance-export.ts'
import { startContentExport } from '../../../../features/instance-export/server/content.ts'
import { loadEntryProbe, probeCollections, resetEntryProbe } from '../../../testing/fixtures/plugins/entry-probe/testing.ts'
import { insertAccounts } from '../../../testing/accounts.ts'

/*
 * A content export (decision 0003 point 11.12): the console's `export --content`. Content and settings in the export's
 * format, and no person or secret: the team, accounts, tokens, passwords, provider and plugin secrets
 * are seeded and searched for byte for byte.
 */

const COLLECTION_FILES = [...probeCollections].sort((a, b) => a.slug.localeCompare(b.slug)).flatMap(collection => [`collections/${collection.slug}.schema.json`, `collections/${collection.slug}.ndjson`])
const SMTP_SECRET = 'smtp-password-that-must-stay-home'
const PLUGIN_SECRET = 'mollie-key-that-must-stay-home'
const SEALED_PLUGIN_SECRET = 'sealed-plugin-secret-0044'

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

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const lines = (bytes: Buffer | undefined) => (bytes?.toString('utf8') ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>)
const read = async (body: AsyncIterable<Uint8Array>) => {
  const parts: Buffer[] = []
  for await (const chunk of body) parts.push(Buffer.from(chunk))
  return Buffer.concat(parts)
}

describe('a content export (decision 0003 point 11.12)', () => {
  let test: TestDatabase
  let root: string
  const vault = createVault('v'.repeat(32))

  const context = (via: ServiceContext['via']): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'CLI' },
    via,
    files: createLocalFiles({ root, publicBaseUrl: 'https://admin.example.com/uploads' }),
    rebuild: { request: () => {}, flush: async () => {} },
    vault,
    adminUrl: 'https://admin.example.com'
  })
  const cli = () => context('cli')

  // A plugin with an ordinary and a secret setting, beside the entry-probe fixture whose collections hold the content.
  const shop: ShadePlugin = {
    name: 'shop',
    version: '1.2.0',
    description: 'Sells things',
    settings: { fields: [{ kind: 'text', name: 'currency', label: 'Currency' }, { kind: 'text', name: 'apiKey', label: 'API key' }], secrets: ['apiKey'] }
  }
  afterAll(() => resetEntryProbe())
  beforeEach(async () => {
    test = await createTestDatabase()
    await loadEntryProbe(test.db, { plugins: [shop] })
    root = await mkdtemp(path.join(tmpdir(), 'shade-content-export-'))
  })
  afterEach(async () => {
    await test.drop()
    await rm(root, { recursive: true, force: true })
  })

  it('holds the content and settings, and no person or secret', async () => {
    // People and secrets of every kind.
    const ann = await createTeamMember(cli(), { email: 'ann.voorbeeld@example.org', name: 'Ann Voorbeeld', role: 'admin', password: 'a long enough password' })
    const token = await createApiToken({ ...context('admin'), actor: { id: ann.id, role: 'admin', name: ann.name } }, { name: 'site build', kind: 'read' })
    await insertAccounts(test.db, [{ email: 'bezoeker@example.org', name: 'Bezoeker Voorbeeld' }])
    await test.db.transaction(tx => writeProviderSettings(tx, cli(), 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: SMTP_SECRET }))
    await test.db.insert(tables.plugins).values({ name: 'shop', enabled: true, settings: { currency: 'EUR', apiKey: PLUGIN_SECRET }, secrets: { apiKey: SEALED_PLUGIN_SECRET } })

    // Content: a post, published and changed since (its draft); a picture.
    const post = await createEntry(cli(), 'entry-probe-posts', { data: { title: 'Contact', slug: 'contact', date: '2026-11-01' } })
    const published = await publishEntry(cli(), 'entry-probe-posts', post.id, {})
    await saveEntry(cli(), 'entry-probe-posts', post.id, { data: { title: 'Contact opnemen', slug: 'contact', date: '2026-11-01' }, baseVersionId: published.meta.latestVersionId })
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(cli(), { filename: 'voorbeeld.png', data: picture })

    const started = await startContentExport(cli())
    expect(started.parts).toEqual({ files: 7 + COLLECTION_FILES.length, collections: probeCollections.length, entries: 1, media: 1, missingMedia: 0, plugins: ['entry-probe', 'shop'] })
    const [audited] = (await listAudit(context('admin'), { action: 'instance.export' })).items
    expect(audited).toMatchObject({ meta: { scope: 'content', bytes: started.bytes, parts: started.parts } })

    const tar = await read(started.body)
    expect(tar.length).toBe(started.bytes)
    const files = untar(tar)
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as InstanceExportManifest
    expect(manifest).toMatchObject({ format: 'shade-export/1', scope: 'content', address: 'https://admin.example.com', plugins: [{ name: 'entry-probe' }, { name: 'shop', version: '1.2.0', trusted: true, enabled: true }] })
    expect([...files.keys()]).toEqual(['README.md', ...manifest.files.map(file => file.path), 'manifest.json'])
    expect(manifest.files.map(file => file.path)).toEqual([
      ...COLLECTION_FILES,
      'media/media.ndjson',
      `media/files/${media.id}/voorbeeld.png`,
      'settings.json',
      'plugins/entry-probe/settings.json',
      'plugins/shop/settings.json'
    ])
    for (const file of manifest.files) expect(sha256(files.get(file.path)!)).toBe(file.sha256)

    // The post with its draft, the settings without their secrets.
    expect(lines(files.get('collections/entry-probe-posts.ndjson'))).toEqual([expect.objectContaining({ id: post.id, status: 'published', data: expect.objectContaining({ title: 'Contact' }), draft: expect.objectContaining({ data: expect.objectContaining({ title: 'Contact opnemen' }) }) })])
    expect(JSON.parse(files.get('settings.json')!.toString('utf8'))).toMatchObject({ providers: { email: { smtp: { host: 'smtp.example.org' } } } })
    expect(JSON.parse(files.get('plugins/shop/settings.json')!.toString('utf8'))).toEqual({ currency: 'EUR' })

    // No person and no secret, byte for byte.
    const [account] = await test.db.select().from(tables.teamCredentials)
    const all = tar.toString('latin1')
    for (const kept of [ann.id, 'ann.voorbeeld@example.org', 'Ann Voorbeeld', 'bezoeker@example.org', 'Bezoeker Voorbeeld', account!.password!, token.raw, SMTP_SECRET, PLUGIN_SECRET, SEALED_PLUGIN_SECRET]) {
      expect(all).not.toContain(kept)
    }
    for (const name of ['password', 'secret', 'token', 'storageKey', 'team.ndjson', 'accounts.ndjson']) expect(all).not.toContain(`"${name}`)
  })

  it('is the console\'s only', async () => {
    for (const via of ['admin', 'mcp'] as const) await expect(startContentExport(context(via))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(startContentExport({ ...cli(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'CLI' } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
