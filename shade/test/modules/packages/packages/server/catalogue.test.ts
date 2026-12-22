import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { desc, eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { auditLog } from '../../../../../modules/audit/audit/server/audit.sql.ts'
import { cataloguePackageFile, finishModuleSetup, moduleSetupCatalogue, readModuleCatalogue } from '../../../../../modules/packages/packages/server/catalogue.ts'
import { moduleSetup } from '../../../../../modules/packages/packages/server/catalogue.sql.ts'
import { modulePackages } from '../../../../../modules/packages/packages/server/packages.sql.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import { packageHash } from '../../../../../kernel/modules/signing.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The module catalogue's reader (decision 0011 point 10, amended by batch RS6c): `SHADE_MODULE_CATALOGUE` names an
 * address or a mirror folder; core reads its signed `index.json` through the catalogue's fetch and lists the presets
 * and packages it holds, each checked against the image's release keys (RS6b). `purposes.json` is gone with the
 * first-run step it fed.
 */

const main = generateModuleKeys()
const stranger = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

const moduleMjsCode = Buffer.from('export default {}', 'utf8')
const serverPackage = (name: string, version = '1.0.0') => ({
  format: 3, kind: 'package', name, version, shade: '*', description: `The ${name} module.`,
  capabilities: {}, uses: [], dashPlaces: {},
  files: [{ path: 'module.mjs', hash: createHash('sha256').update(moduleMjsCode).digest('hex'), size: moduleMjsCode.length }]
})
const signedPages = signModuleFile(serverPackage('pages'), main.privateKeyPem, 'main')
const signedPages2 = signModuleFile(serverPackage('pages', '1.1.0'), main.privateKeyPem, 'main')

const websiteManifest = {
  id: 'website',
  title: { en: 'A website' },
  language: 'en',
  starter: 'owner',
  sampleContent: false,
  modules: ['search'],
  packages: [{ name: 'pages', range: '^1.0.0' }]
}

const indexFile = () => signModuleFile({
  kind: 'index',
  sequence: 2,
  date: '2026-12-16',
  packages: [
    { name: 'pages', version: '1.0.0', sha256: packageHash(signedPages), shade: '*', signer: 'main' },
    { name: 'pages', version: '1.1.0', sha256: packageHash(signedPages2), shade: '*', signer: 'main' }
  ],
  presets: [websiteManifest]
}, main.privateKeyPem, 'main')

/** A mirror folder holding the signed index and the packages at the fixed paths. */
async function mirror(index: unknown = indexFile()): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-catalogue-'))
  await mkdir(join(dir, 'packages'))
  await writeFile(join(dir, 'index.json'), JSON.stringify(index))
  await writeFile(join(dir, 'packages', 'pages-1.0.0.json'), JSON.stringify(signedPages))
  await writeFile(join(dir, 'packages', 'pages-1.1.0.json'), JSON.stringify(signedPages2))
  // Format 3: each package's bytes under `.files/<hash>`, beside the manifest.
  for (const signed of [signedPages, signedPages2]) {
    const manifest = signed as unknown as { name: string, version: string, files: { hash: string }[] }
    const filesDir = join(dir, 'packages', `${manifest.name}-${manifest.version}.files`)
    await mkdir(filesDir, { recursive: true })
    for (const ref of manifest.files ?? []) {
      await writeFile(join(filesDir, ref.hash), moduleMjsCode)
    }
  }
  return dir
}

describe('the module catalogue (decision 0011 point 10, amended by RS6c)', () => {
  let test: TestDatabase
  const as = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: testActor(role),
    releaseKeys
  })

  beforeAll(async () => {
    test = await createTestDatabase()
  })
  afterAll(async () => {
    await test.drop()
  })

  it('lists the presets and packages of the signed index, each a release-signed package on the package path', async () => {
    const dir = await mirror()
    try {
      const catalogue = await readModuleCatalogue({ releaseKeys }, { catalogue: dir })
      expect(catalogue?.presets).toEqual([websiteManifest])
      expect(catalogue?.packages).toEqual([
        { name: 'pages', version: '1.0.0', signer: 'official', path: 'package' },
        { name: 'pages', version: '1.1.0', signer: 'official', path: 'package' }
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('shows nothing without a source, or with a folder that holds no index', async () => {
    expect(await readModuleCatalogue({ releaseKeys }, { catalogue: null })).toBeNull()
    const empty = await mkdtemp(join(tmpdir(), 'shade-catalogue-empty-'))
    try {
      expect(await readModuleCatalogue({ releaseKeys }, { catalogue: empty })).toBeNull()
      expect(await readModuleCatalogue({ releaseKeys }, { catalogue: join(empty, 'missing') })).toBeNull()
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('refuses a forged index: one signed by another key, or altered after signing', async () => {
    const forged = await mirror(signModuleFile({ kind: 'index', sequence: 2, date: '2026-12-16', packages: [], presets: [] }, stranger.privateKeyPem, 'main'))
    const altered = await mirror({ ...indexFile(), sequence: 99 })
    try {
      await expect(readModuleCatalogue({ releaseKeys }, { catalogue: forged })).rejects.toThrow(/not signed by a release key/)
      await expect(readModuleCatalogue({ releaseKeys }, { catalogue: altered })).rejects.toThrow(/not signed by a release key/)
    } finally {
      await rm(forged, { recursive: true, force: true })
      await rm(altered, { recursive: true, force: true })
    }
  })

  it('gives a package’s file exactly as the catalogue holds it — the index’s newest version of the name', async () => {
    const dir = await mirror()
    try {
      expect(await cataloguePackageFile(as(), { catalogue: dir, approvalsOn: false }, 'pages')).toEqual(signedPages2)
      await expect(cataloguePackageFile(as(), { catalogue: dir, approvalsOn: false }, 'absent')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(cataloguePackageFile(as(), { catalogue: null, approvalsOn: false }, 'pages')).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(cataloguePackageFile(as('editor'), { catalogue: dir, approvalsOn: false }, 'pages')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('asks only while no module is installed and nobody went through it, and once skipped never again', async () => {
    const dir = await mirror()
    try {
      await expect(moduleSetupCatalogue(as('editor'), { catalogue: dir, approvalsOn: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect((await moduleSetupCatalogue(as(), { catalogue: dir, approvalsOn: false }))?.packages).toHaveLength(2)
      // A module installed by hand: the instance is set up, nothing to ask.
      await test.owner.insert(modulePackages).values({ name: 'pages', version: '1.0.0', package: {}, signedBy: 'main', signer: 'official' })
      expect(await moduleSetupCatalogue(as(), { catalogue: dir, approvalsOn: false })).toBeNull()
      await test.owner.delete(modulePackages).where(eq(modulePackages.name, 'pages'))

      await finishModuleSetup(as(), { skipped: true })
      await finishModuleSetup(as(), { skipped: false })
      expect(await moduleSetupCatalogue(as(), { catalogue: dir, approvalsOn: false })).toBeNull()
      expect(await test.owner.select().from(moduleSetup)).toHaveLength(1)
      // Recorded once, as it ended.
      const entries = await test.owner.select().from(auditLog).where(eq(auditLog.action, 'packages.setup')).orderBy(desc(auditLog.createdAt))
      expect(entries).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
