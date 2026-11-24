import '../../../../exports/manifest-parts.ts'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { desc, eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { auditLog } from '../../../../features/audit/server/audit.sql.ts'
import { cataloguePackageFile, finishPluginSetup, pluginSetupCatalogue, readPluginCatalogue } from '../../../../features/plugin-manager/server/catalogue.ts'
import { pluginSetup } from '../../../../features/plugin-manager/server/catalogue.sql.ts'
import { pluginPackages } from '../../../../features/plugin-manager/server/packages.sql.ts'
import { generatePluginKeys, signPluginFile } from '../../../../features/plugin-manager/server/signatures.ts'

/*
 * The plugin catalogue and the first-run step (decision 0007 point 10): the operator's folder of packages and
 * purposes, read as data; each package listed with the path a manual upload of it takes.
 */

const purposes = {
  purposes: [
    { id: 'content', title: { en: 'Content', nl: 'Inhoud' }, plugins: ['pages', 'letters'], preselected: true },
    { id: 'shop', title: { en: 'A shop' }, plugins: ['till'] }
  ],
  offered: ['loader']
}

const serverPackage = (name: string, requires?: Record<string, string>) => ({ format: 2, name, version: '1.0.0', description: `The ${name} plugin.`, ...(requires ? { requires } : {}), code: '' })
const sandboxPackage = { format: 1, formatVersion: 2, name: 'loader', version: '0.2.0', description: 'Loads things.', capabilities: {}, routes: [], code: 'export default {}' }

describe('the plugin catalogue (decision 0007 point 10)', () => {
  let test: TestDatabase
  let dir: string
  const keys = generatePluginKeys()
  const trustedPluginKeys = [{ name: 'official', publicKey: keys.publicKey }]
  const config = () => ({ catalogue: dir, approvalsOn: false })

  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role, name: 'CLI' },
    via: 'admin',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} },
    trustedPluginKeys
  })

  beforeAll(async () => {
    test = await createTestDatabase()
    dir = await mkdtemp(join(tmpdir(), 'shade-catalogue-'))
    await writeFile(join(dir, 'purposes.json'), JSON.stringify(purposes))
    await writeFile(join(dir, 'pages.json'), JSON.stringify(signPluginFile(serverPackage('pages'), keys.privateKeyPem, 'official')))
    await writeFile(join(dir, 'letters.json'), JSON.stringify(serverPackage('letters', { pages: '^1.0.0' })))
    await writeFile(join(dir, 'till.json'), JSON.stringify(signPluginFile(serverPackage('till'), generatePluginKeys().privateKeyPem, 'someone')))
    await writeFile(join(dir, 'loader.json'), JSON.stringify(sandboxPackage))
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
    await test.drop()
  })

  it('lists each package with the path a manual upload of it takes', async () => {
    const catalogue = await readPluginCatalogue({ trustedPluginKeys }, config())
    expect(catalogue?.purposes.map(purpose => [purpose.id, purpose.preselected])).toEqual([['content', true], ['shop', false]])
    expect(catalogue?.offered).toEqual(['loader'])
    expect(catalogue?.packages).toEqual([
      { name: 'letters', version: '1.0.0', description: 'The letters plugin.', requires: ['pages'], signer: 'unsigned', path: 'package' },
      { name: 'loader', version: '0.2.0', description: 'Loads things.', requires: [], signer: 'unsigned', path: 'sandbox' },
      { name: 'pages', version: '1.0.0', description: 'The pages plugin.', requires: [], signer: 'trusted', path: 'package' },
      { name: 'till', version: '1.0.0', description: 'The till plugin.', requires: [], signer: 'unknown', path: 'package' }
    ])
    // With approvals on, a server package no trusted key signed goes to approval, as its upload would.
    const approving = await readPluginCatalogue({ trustedPluginKeys }, { catalogue: dir, approvalsOn: true })
    expect(approving?.packages.filter(item => item.path === 'approval').map(item => item.name)).toEqual(['letters', 'till'])
  })

  it('shows nothing without a folder, or with one that holds no package', async () => {
    expect(await readPluginCatalogue({}, { catalogue: null, approvalsOn: false })).toBeNull()
    expect(await readPluginCatalogue({}, { catalogue: join(dir, 'missing'), approvalsOn: false })).toBeNull()
    const empty = await mkdtemp(join(tmpdir(), 'shade-catalogue-empty-'))
    try {
      await writeFile(join(empty, 'purposes.json'), JSON.stringify(purposes))
      expect(await readPluginCatalogue({}, { catalogue: empty, approvalsOn: false })).toBeNull()
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('fails naming the file when the operator built the catalogue wrong', async () => {
    const broken = await mkdtemp(join(tmpdir(), 'shade-catalogue-broken-'))
    try {
      await writeFile(join(broken, 'purposes.json'), JSON.stringify({ purposes: [] }))
      await writeFile(join(broken, 'pages.json'), JSON.stringify(serverPackage('pages')))
      await expect(readPluginCatalogue({}, { catalogue: broken, approvalsOn: false })).rejects.toThrow(/purposes\.json is not valid/)
      await writeFile(join(broken, 'purposes.json'), JSON.stringify(purposes))
      await writeFile(join(broken, 'other.json'), JSON.stringify(serverPackage('pages')))
      await expect(readPluginCatalogue({}, { catalogue: broken, approvalsOn: false })).rejects.toThrow(/is not a package named other/)
    } finally {
      await rm(broken, { recursive: true, force: true })
    }
  })

  it('gives a package’s file exactly as it is, and only one the folder lists', async () => {
    expect(await cataloguePackageFile(as(), config(), 'letters')).toEqual(serverPackage('letters', { pages: '^1.0.0' }))
    await expect(cataloguePackageFile(as(), config(), 'purposes')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(cataloguePackageFile(as(), config(), '../catalogue')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(cataloguePackageFile(as(), { catalogue: null, approvalsOn: false }, 'letters')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(cataloguePackageFile(as('editor'), config(), 'letters')).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })

  it('asks only while no plugin is installed and nobody went through it, and once skipped never again', async () => {
    await expect(pluginSetupCatalogue(as('editor'), config())).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect((await pluginSetupCatalogue(as(), config()))?.packages).toHaveLength(4)
    // A plugin installed by hand: the instance is set up, nothing to ask.
    await test.db.insert(pluginPackages).values({ name: 'pages', version: '1.0.0', package: {}, signedBy: 'official' })
    expect(await pluginSetupCatalogue(as(), config())).toBeNull()
    await test.db.delete(pluginPackages).where(eq(pluginPackages.name, 'pages'))

    await finishPluginSetup(as(), { skipped: true })
    await finishPluginSetup(as(), { skipped: false })
    expect(await pluginSetupCatalogue(as(), config())).toBeNull()
    expect(await test.db.select().from(pluginSetup)).toHaveLength(1)
    // Recorded once, as it ended.
    const entries = await test.db.select().from(auditLog).where(eq(auditLog.action, 'plugins.setup')).orderBy(desc(auditLog.createdAt))
    expect(entries.map(entry => entry.summary)).toEqual(['Skipped the first-run plugin step'])
    await expect(finishPluginSetup(as('editor'), { skipped: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})
