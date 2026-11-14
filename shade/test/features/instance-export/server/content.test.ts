import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearCollections, resetPermissions } from '../../../../plugin-sdk/testing.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { noopHooks } from '../../../../kernel/hooks.ts'
import { loadPlugins } from '../../../../kernel/plugins/loader.ts'
import { readTarHeader, TAR_BLOCK } from '../../../../kernel/tar.ts'
import { createVault } from '../../../../kernel/vault.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import * as tables from '../../../../exports/tables.ts'
import { listAudit, SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import '../../../../features/email/server/email.ts'
import { createEntry, publishEntry, saveEntry } from '../../../../features/entries/server/index.ts'
import { formSubmissions } from '../../../../features/forms/server/forms.sql.ts'
import { createLocalFiles } from '../../../../features/media/server/files/index.ts'
import { uploadMedia } from '../../../../features/media/server/media.ts'
import { writeProviderSettings } from '../../../../features/providers/server/settings.ts'
import { createApiToken, createTeamMember } from '../../../../features/team/server/team.ts'
import { users } from '../../../../features/users/server/users.sql.ts'
import type { InstanceExportManifest } from '../../../../features/instance-export/shared/instance-export.ts'
import { startContentExport } from '../../../../features/instance-export/server/content.ts'

/*
 * A content export (decision 0003 point 11.12): the console's `export --content`. Content and settings in the export's
 * format, and no person or secret: the team, users, form submissions, tokens, passwords, provider and plugin secrets and
 * visitor IP hashes are seeded and searched for byte for byte.
 */

const SMTP_SECRET = 'smtp-password-that-must-stay-home'
const PLUGIN_SECRET = 'mollie-key-that-must-stay-home'
const SEALED_PLUGIN_SECRET = 'sealed-plugin-secret-0044'
const IP_HASH = 'visitor-ip-hash-content-export'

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

describe.skipIf(!TEST_DATABASE_URL)('a content export (decision 0003 point 11.12)', () => {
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
    hooks: noopHooks,
    vault,
    adminUrl: 'https://admin.example.com'
  })
  const cli = () => context('cli')

  // A plugin with an ordinary and a secret setting; the built-in collections (forms) come with every load.
  beforeAll(async () => {
    clearCollections()
    resetPermissions()
    await loadPlugins([{
      name: 'shop',
      version: '1.2.0',
      description: 'Sells things',
      settings: { fields: [{ kind: 'text', name: 'currency', label: 'Currency' }, { kind: 'text', name: 'apiKey', label: 'API key' }], secrets: ['apiKey'] }
    }], { db: undefined as never, migrate: false })
  })
  afterAll(async () => {
    await loadPlugins([], { db: undefined as never, migrate: false })
    clearCollections()
    resetPermissions()
  })
  beforeEach(async () => {
    test = await createTestDatabase()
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
    await test.db.insert(users).values({ email: 'bezoeker@example.org', name: 'Bezoeker Voorbeeld', emailVerified: true })
    await test.db.transaction(tx => writeProviderSettings(tx, cli(), 'email', { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'info@example.org', smtp: { host: 'smtp.example.org', port: 587, secure: false, username: 'info@example.org' } }, { smtpPassword: SMTP_SECRET }))
    await test.db.insert(tables.plugins).values({ name: 'shop', enabled: true, settings: { currency: 'EUR', apiKey: PLUGIN_SECRET }, secrets: { apiKey: SEALED_PLUGIN_SECRET } })

    // Content: a form, published and changed since (its draft), with submissions; a picture.
    const form = await createEntry(cli(), 'forms', { data: { title: 'Contact', fields: [{ label: 'Naam', type: 'text' }], submitLabel: 'Verstuur', successMessage: 'Dank je' } })
    const published = await publishEntry(cli(), 'forms', form.id, {})
    await saveEntry(cli(), 'forms', form.id, { data: { title: 'Contact opnemen', fields: [{ label: 'Naam', type: 'text' }], submitLabel: 'Verstuur', successMessage: 'Dank je' }, baseVersionId: published.meta.latestVersionId })
    await test.db.insert(formSubmissions).values({ formId: form.id, answers: [{ id: 'a', label: 'Naam', value: 'Jan Voorbeeld' }], ipHash: IP_HASH })
    const picture = new Uint8Array(await sharp({ create: { width: 30, height: 20, channels: 3, background: '#3a7' } }).png().toBuffer())
    const media = await uploadMedia(cli(), { filename: 'voorbeeld.png', data: picture })

    const started = await startContentExport(cli())
    expect(started.parts).toEqual({ files: 8, collections: 1, entries: 1, media: 1, missingMedia: 0, plugins: ['shop'] })
    const [audited] = (await listAudit(context('admin'), { action: 'instance.export' })).items
    expect(audited).toMatchObject({ meta: { scope: 'content', bytes: started.bytes, parts: started.parts } })

    const tar = await read(started.body)
    expect(tar.length).toBe(started.bytes)
    const files = untar(tar)
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8')) as InstanceExportManifest
    expect(manifest).toMatchObject({ format: 'shade-export/1', scope: 'content', address: 'https://admin.example.com', plugins: [{ name: 'shop', version: '1.2.0', trusted: true, enabled: true }] })
    expect([...files.keys()]).toEqual(['README.md', ...manifest.files.map(file => file.path), 'manifest.json'])
    expect(manifest.files.map(file => file.path)).toEqual([
      'collections/forms.schema.json',
      'collections/forms.ndjson',
      'media/media.ndjson',
      `media/files/${media.id}/voorbeeld.png`,
      'settings.json',
      'plugins/shop/settings.json'
    ])
    for (const file of manifest.files) expect(sha256(files.get(file.path)!)).toBe(file.sha256)

    // The form's definition with its draft, the settings without their secrets.
    expect(lines(files.get('collections/forms.ndjson'))).toEqual([expect.objectContaining({ id: form.id, status: 'published', data: expect.objectContaining({ title: 'Contact' }), draft: expect.objectContaining({ data: expect.objectContaining({ title: 'Contact opnemen' }) }) })])
    expect(JSON.parse(files.get('settings.json')!.toString('utf8'))).toMatchObject({ providers: { email: { smtp: { host: 'smtp.example.org' } } } })
    expect(JSON.parse(files.get('plugins/shop/settings.json')!.toString('utf8'))).toEqual({ currency: 'EUR' })

    // No person and no secret, byte for byte.
    const [account] = await test.db.select().from(tables.authAccounts)
    const all = tar.toString('latin1')
    for (const kept of [ann.id, 'ann.voorbeeld@example.org', 'Ann Voorbeeld', 'bezoeker@example.org', 'Bezoeker Voorbeeld', 'Jan Voorbeeld', IP_HASH, account!.password!, token.raw, SMTP_SECRET, PLUGIN_SECRET, SEALED_PLUGIN_SECRET]) {
      expect(all).not.toContain(kept)
    }
    for (const name of ['password', 'secret', 'token', 'ipHash', 'storageKey', 'team.ndjson', 'users.ndjson', 'forms/']) expect(all).not.toContain(`"${name}`)
  })

  it('is the console\'s only', async () => {
    for (const via of ['admin', 'mcp'] as const) await expect(startContentExport(context(via))).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(startContentExport({ ...cli(), actor: { id: SYSTEM_ACTOR_ID, role: 'editor', name: 'CLI' } })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
