// The capability check the API runs (a module without `files` is refused), as the module manager registers it.
import { FilesParamsSchema, PLUGIN_FILES_TOTAL_MAX_BYTES } from '../../../../../modules/files/files/shared/capability.ts'
import '../../../../../modules/packages/packages/server/capabilities.ts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { loadModules } from '../../../../../exports/installed-all.ts'
import type { Actor } from '../../../../../kernel/actor.ts'
import { asModule, type ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { defineModule } from '../../../../../kernel/modules/define.ts'
import { setInstalledModuleSwitch } from '../../../../../kernel/modules/switch.ts'
import { fileRowsOf, forgetFiles, moduleFiles, PLUGIN_FILE_MAX_BYTES } from '../../../../../modules/files/files/server/files.ts'
import { readCounter } from '../../../../../kernel/counters/index.ts'
// The purge of files by retention kind, as the API loads it.
import '../../../../../modules/files/files/server/purge.ts'
import { previewPurge, purgeExpired } from '../../../../../features/retention/server/retention.ts'

/*
 * Private files (decision 0013 point 17: in Postgres, never served): a module keeps its own
 * files, within its declared total, and reads only its own.
 */

const shop = defineModule({
  name: 'shop',
  version: '1.0.0',
  description: 'Test only',
  retention: [{ key: 'invoices', label: 'labels.invoices', defaultDays: 30, minDays: 1 }],
  capabilities: { files: { maxBytes: 1000, data: { purpose: 'labels.invoices', personal: 'none', retention: 'invoices' } } }
})
/** Another module with files: it never sees the shop's. */
const other = defineModule({
  name: 'other',
  version: '1.0.0',
  description: 'Test only',
  capabilities: { files: { maxBytes: 1000, data: { purpose: 'labels.notes', personal: 'none' } } }
})
/** Without the capability. */
const quiet = defineModule({ name: 'quiet', version: '1.0.0', description: 'Test only' })

const bytes = (text: string) => new TextEncoder().encode(text)
const pdf = { contentType: 'application/pdf' }

describe('private files of plugins (decision 0013 point 17)', () => {
  let test: TestDatabase
  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([shop, other, quiet], { db: test.db, migrate: false })
  })
  afterAll(async () => {
    await loadModules([], { db: undefined as never, migrate: false })
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    setInstalledModuleSwitch(['shop', 'other', 'quiet'], ['shop', 'other', 'quiet'])
    for (const table of [tables.moduleFileData, tables.counters, tables.auditLog]) await test.owner.delete(table)
  })

  const system: Actor = { id: '00000000-0000-0000-0000-000000000000', role: 'admin', name: 'System' }
  const ctx = (actor: Actor | null = null): ServiceContext => ({ db: test.db, actor, via: actor ? 'admin' : 'api' } as ServiceContext)
  const files = (plugin: string) => moduleFiles(asModule(ctx(), plugin))

  it('keeps a plugin\'s files, replaces one by its key, lists them by prefix, and gives each plugin only its own', async () => {
    await files('shop').put('invoices/2026-0001.pdf', bytes('%PDF one'), pdf)
    await files('shop').put('invoices/2026-0002.pdf', bytes('%PDF two'), pdf)
    await files('shop').put('notes.txt', bytes('hi'), { contentType: 'text/plain' })
    const first = await files('shop').get('invoices/2026-0001.pdf')
    expect(first).toMatchObject({ key: 'invoices/2026-0001.pdf', contentType: 'application/pdf', size: 8 })
    expect(new TextDecoder().decode(first!.body)).toBe('%PDF one')
    await files('shop').put('invoices/2026-0001.pdf', bytes('%PDF new'), pdf)
    const replaced = await files('shop').get('invoices/2026-0001.pdf')
    expect(new TextDecoder().decode(replaced!.body)).toBe('%PDF new')
    expect(replaced!.createdAt).toBe(first!.createdAt)
    const page = await files('shop').list({ prefix: 'invoices/', limit: 1 })
    expect(page.files.map(file => file.key)).toEqual(['invoices/2026-0001.pdf'])
    expect((await files('shop').list({ prefix: 'invoices/', cursor: page.cursor! })).files.map(file => file.key)).toEqual(['invoices/2026-0002.pdf'])
    // Another module's keys are its own: the same key is another file, and the shop's are out of reach.
    expect(await files('other').get('invoices/2026-0001.pdf')).toBeNull()
    expect((await files('other').list()).files).toEqual([])
    // A page is 1 to 1000 keys, as kv's: more is refused, not quietly cut (review foundation 11).
    await expect(files('shop').list({ limit: 5000 })).rejects.toMatchObject({ code: 'VALIDATION' })
    await files('shop').delete('notes.txt')
    expect(await files('shop').get('notes.txt')).toBeNull()
  })

  it('refuses a plugin without the capability, core\'s own contexts, odd keys, and files past the plugin\'s total', async () => {
    await expect(files('quiet').put('a.pdf', bytes('x'), pdf)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(moduleFiles(ctx(system)).get('a.pdf')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    for (const key of ['', '../a.pdf', 'a/../b', '/a.pdf', 'a b.pdf', 'a//b', 'x'.repeat(201)]) {
      await expect(files('shop').put(key, bytes('x'), pdf), key).rejects.toMatchObject({ code: 'VALIDATION' })
    }
    await expect(files('shop').put('a.pdf', bytes('x'), { contentType: 'pdf' })).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(files('shop').put('big.bin', new Uint8Array(PLUGIN_FILE_MAX_BYTES + 1), { contentType: 'application/octet-stream' })).rejects.toMatchObject({ code: 'VALIDATION' })
    // The shop may keep 1000 bytes together; replacing a file counts its new size only.
    await files('shop').put('a.bin', new Uint8Array(600), { contentType: 'application/octet-stream' })
    await expect(files('shop').put('b.bin', new Uint8Array(500), { contentType: 'application/octet-stream' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await files('shop').put('a.bin', new Uint8Array(900), { contentType: 'application/octet-stream' })
    // Written at the same moment, they still can't pass it together.
    await files('shop').delete('a.bin')
    const results = await Promise.allSettled(Array.from({ length: 4 }, (_, i) => files('shop').put(`c${i}.bin`, new Uint8Array(400), { contentType: 'application/octet-stream' })))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2)
    // The files-bytes counter kept on write says the same: 800 bytes of the shop's 1000.
    expect(await readCounter(test.db, 'shop', 'files-bytes')).toBe(800)
  })

  it('is kept with the change it belongs to: none when that rolls back', async () => {
    await expect(test.db.transaction(async (tx) => {
      await moduleFiles(Object.create(asModule(ctx(), 'shop'), { db: { value: tx } }) as ServiceContext).put('invoices/x.pdf', bytes('%PDF'), pdf)
      throw new Error('the order could not be paid')
    })).rejects.toThrow('the order could not be paid')
    expect(await files('shop').get('invoices/x.pdf')).toBeNull()
  })

  it('purges the files older than the plugin\'s retention kind, and is backed up and deleted when it is uninstalled', async () => {
    await files('shop').put('invoices/old.pdf', bytes('%PDF'), pdf)
    await files('other').put('notes.txt', bytes('kept'), { contentType: 'text/plain' })
    expect(await purgeExpired(ctx(system))).not.toHaveProperty('shop.invoices')
    // 31 days later: past the shop's 30 days, in retention's own purge and its preview; the other module declares no
    // retention, so keeps its own.
    const later = new Date(Date.now() + 31 * 86_400_000)
    expect(await previewPurge(ctx(system), later)).toMatchObject({ 'shop.invoices': 1 })
    expect(await purgeExpired(ctx(system), later)).toMatchObject({ 'shop.invoices': 1 })
    expect(await files('shop').get('invoices/old.pdf')).toBeNull()
    expect(await files('other').get('notes.txt')).not.toBeNull()
    // Its backup keeps each body as base64; then they go.
    expect(await fileRowsOf(test, 'other')).toMatchObject([{ key: 'notes.txt', body: Buffer.from('kept').toString('base64') }])
    expect(await forgetFiles(test, 'other')).toBe(1)
    expect((await files('other').list()).files).toEqual([])
  })
})

describe('the files capability (review plugins 9)', () => {
  it('refuses files kept per account, which nothing finds or erases yet', () => {
    const data = (personal: string) => FilesParamsSchema.safeParse({ maxBytes: 1000, data: { purpose: 'x', personal } }).success
    expect(data('account')).toBe(false)
    expect(data('person')).toBe(true)
    expect(data('none')).toBe(true)
  })

  it('allows at most 1 GB together, for small files such as invoices and labels', () => {
    const total = (maxBytes: number) => FilesParamsSchema.safeParse({ maxBytes, data: { purpose: 'x', personal: 'none' } }).success
    expect(PLUGIN_FILES_TOTAL_MAX_BYTES).toBe(1024 ** 3)
    expect(total(PLUGIN_FILES_TOTAL_MAX_BYTES)).toBe(true)
    expect(total(PLUGIN_FILES_TOTAL_MAX_BYTES + 1)).toBe(false)
  })
})
