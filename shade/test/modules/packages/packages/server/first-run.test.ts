import '../../../../../exports/register-modules.ts'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'

import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { packageHash } from '../../../../../kernel/modules/signing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { applyConfiguredFlavour, chooseFirstRun, firstRunOverview } from '../../../../../modules/packages/packages/server/first-run.ts'
import { readSiteSettings } from '../../../../../modules/settings/settings/server/index.ts'
import { flavourPath, packagePath } from '../../../../../modules/packages/packages/shared/flavour.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner is made, the screen sets the
 * site's language first — before any package is fetched or installed (audit A4) — then installs one flavour through
 * RS6c's pipeline against a local mirror; the bare flavour fetches nothing. `SHADE_FLAVOUR` makes the same choice at
 * the owner's first sign-in, without the screen, never with sample content; blank means ask, and on an instance
 * already set up it does nothing. The fixtures are the flavour test's: a mirror signed by the test release key.
 */

const main = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

const leafletsModule = defineModule({ name: 'leaflets', version: '1.2.0', description: 'The leaflets module.' })

const pkg = (name: string, version: string) => ({
  format: 2, kind: 'package', name, version, shade: '*', description: `The ${name} module.`,
  capabilities: {}, uses: [], adminPlaces: {}, files: { 'module.mjs': 'export default {}' }
})
const signedLeaflets = signModuleFile(pkg('leaflets', '1.2.0'), main.privateKeyPem, 'main')

const manifest = {
  id: 'website',
  title: { en: 'A website', nl: 'Een website' },
  language: 'nl',
  starter: 'owner',
  sampleContent: false,
  modules: [],
  packages: [{ name: 'leaflets', range: '^1.0.0' }]
}

const indexFile = () => signModuleFile({
  kind: 'index',
  sequence: 7,
  date: '2026-12-16',
  packages: [{ name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets), shade: '*', signer: 'main' }],
  flavours: [manifest]
}, main.privateKeyPem, 'main')

const listFile = () => signModuleFile({
  kind: 'flavour',
  id: 'website',
  sequence: 3,
  date: '2026-12-16',
  modules: [{ name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) }]
}, main.privateKeyPem, 'main')

const LEAFLETS_FILE = packagePath('leaflets', '1.2.0')
const FLAVOUR_FILE = flavourPath('website')

/** A local mirror holding the signed files at the fixed paths. */
async function mirror(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-first-run-'))
  await mkdir(join(dir, 'flavours'))
  await mkdir(join(dir, 'packages'))
  await writeFile(join(dir, 'index.json'), JSON.stringify(indexFile()))
  await writeFile(join(dir, FLAVOUR_FILE), JSON.stringify(listFile()))
  await writeFile(join(dir, LEAFLETS_FILE), JSON.stringify(signedLeaflets))
  return dir
}

describe('the first run on the owner link (batch RS6d)', () => {
  let test: TestDatabase
  const admin = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), releaseKeys, trustedModuleKeys: [] })
  const config = (dir: string | null, flavour: 'website' | 'shop' | 'bookings' | 'bare' | null = null) => ({ catalogue: dir, flavour })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([leafletsModule], { db: test.db, migrate: false, modulesDir: '.' })
  })
  afterAll(async () => {
    setInstalledModuleSwitch([], [])
    resetPermissions()
    await test.drop()
  })
  beforeEach(async () => {
    await test.owner.delete(tables.modulePackages)
    await test.owner.delete(tables.modules)
    await test.owner.delete(tables.instanceRestarts)
    await test.owner.delete(tables.moduleSetup)
    await refreshInstalledModuleSwitch(test)
  })

  it('shows the flavours with the fetch address in plain words, and null once the step is done', async () => {
    const dir = await mirror()
    try {
      const overview = await firstRunOverview(admin(), config(dir))
      expect(overview).not.toBeNull()
      expect(overview!.catalogue).toEqual({ kind: 'folder', label: dir })
      expect(overview!.flavours.map(f => [f.id, !!f.manifest, f.bare])).toEqual([
        ['website', true, false], ['shop', false, false], ['bookings', false, false], ['bare', false, true]
      ])
      expect(overview!.languages.map(l => l.code)).toEqual(['en', 'nl'])
      // Gone through: the overview answers null.
      await chooseFirstRun(admin(), { language: 'en', flavour: 'bare' }, config(dir))
      expect(await firstRunOverview(admin(), config(dir))).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('sets the language first, then installs the flavour, and marks the step done', async () => {
    const dir = await mirror()
    try {
      const result = await chooseFirstRun(admin(), { language: 'en', flavour: 'website', sampleContent: false }, config(dir))
      expect(result.flavour).toBe('website')
      expect(result.language).toBe('en')
      expect(result.installed).toEqual([{ name: 'leaflets', version: '1.2.0', signer: 'main' }])
      expect(result.restartRequestedAt).not.toBeNull()
      // The language was set before the package went on: the settings read English already.
      expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('en')
      const audits = await test.owner.select({ action: tables.auditLog.action, meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.flavour'))
      expect(audits).toContainEqual(expect.objectContaining({ meta: expect.objectContaining({ firstRun: true, language: 'en' }) }))
      // A second choice is refused: the step is closed.
      await expect(chooseFirstRun(admin(), { language: 'nl', flavour: 'bare' }, config(dir))).rejects.toMatchObject({ code: 'CONFLICT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('the bare flavour sets only the language and fetches nothing', async () => {
    const result = await chooseFirstRun(admin(), { language: 'nl', flavour: 'bare' }, config(null))
    expect(result).toMatchObject({ flavour: 'bare', language: 'nl', installed: [], switchedOn: [], restartRequestedAt: null })
    expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('nl')
    expect(await test.owner.$count(tables.modulePackages)).toBe(0)
  })

  it('SHADE_FLAVOUR makes the choice at the owner’s first sign-in, in the flavour’s language, never with sample content', async () => {
    const dir = await mirror()
    try {
      const result = await applyConfiguredFlavour(admin(), config(dir, 'website'))
      expect(result).not.toBeNull()
      expect(result).toMatchObject({ flavour: 'website', language: 'nl', sampleContent: false })
      expect(result!.installed).toEqual([{ name: 'leaflets', version: '1.2.0', signer: 'main' }])
      // The flavour manifest's language was set first (it says nl), before the package went on.
      expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('nl')
      // Already set up now: it does nothing.
      expect(await applyConfiguredFlavour(admin(), config(dir, 'website'))).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('SHADE_FLAVOUR blank means ask, and a flavour the catalogue does not ship changes nothing', async () => {
    const dir = await mirror()
    try {
      expect(await applyConfiguredFlavour(admin(), config(dir, null))).toBeNull()
      // shop ships no manifest yet (RS8): logged, nothing installed, the step still open.
      expect(await applyConfiguredFlavour(admin(), config(dir, 'shop'))).toBeNull()
      expect(await test.owner.$count(tables.modulePackages)).toBe(0)
      expect(await firstRunOverview(admin(), config(dir))).not.toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
