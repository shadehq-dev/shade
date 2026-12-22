import '../../../../../exports/register-modules.ts'
import { createHash } from 'node:crypto'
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
import { applyConfiguredPreset, chooseFirstRun, firstRunOverview } from '../../../../../modules/packages/packages/server/first-run.ts'
import { readSiteSettings } from '../../../../../modules/settings/settings/server/index.ts'
import { presetPath, packagePath } from '../../../../../modules/packages/packages/shared/preset.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The first run on the owner link (decision 0019 point 5.5, batch RS6d): after the owner is made, the screen sets the
 * site's language first — before any package is fetched or installed (audit A4) — then installs one preset through
 * RS6c's pipeline against a local mirror; the bare preset fetches nothing. `SHADE_PRESET` makes the same choice at
 * the owner's first sign-in, without the screen, never with sample content; blank means ask, and on an instance
 * already set up it does nothing. The fixtures are the preset test's: a mirror signed by the test release key.
 */

const main = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

const leafletsModule = defineModule({ name: 'leaflets', version: '1.2.0', description: 'The leaflets module.' })

const moduleMjsCode = Buffer.from('export default {}', 'utf8')
const pkg = (name: string, version: string) => ({
  format: 3, kind: 'package', name, version, shade: '*', description: `The ${name} module.`,
  capabilities: {}, uses: [], dashPlaces: {},
  files: [{ path: 'module.mjs', hash: createHash('sha256').update(moduleMjsCode).digest('hex'), size: moduleMjsCode.length }]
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
  presets: [manifest]
}, main.privateKeyPem, 'main')

const listFile = () => signModuleFile({
  kind: 'preset',
  id: 'website',
  sequence: 3,
  date: '2026-12-16',
  modules: [{ name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) }]
}, main.privateKeyPem, 'main')

const LEAFLETS_FILE = packagePath('leaflets', '1.2.0')
const PRESET_FILE = presetPath('website')

/** A local mirror holding the signed files at the fixed paths. */
async function mirror(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-first-run-'))
  await mkdir(join(dir, 'presets'))
  await mkdir(join(dir, 'packages'))
  await writeFile(join(dir, 'index.json'), JSON.stringify(indexFile()))
  await writeFile(join(dir, PRESET_FILE), JSON.stringify(listFile()))
  await writeFile(join(dir, LEAFLETS_FILE), JSON.stringify(signedLeaflets))
  // Format 3: the package's bytes under `.files/<hash>`, beside the manifest.
  const manifest = signedLeaflets as unknown as { name: string, version: string, files: { hash: string }[] }
  const filesDir = join(dir, 'packages', `${manifest.name}-${manifest.version}.files`)
  await mkdir(filesDir, { recursive: true })
  for (const ref of manifest.files ?? []) {
    await writeFile(join(filesDir, ref.hash), moduleMjsCode)
  }
  return dir
}

describe('the first run on the owner link (batch RS6d)', () => {
  let test: TestDatabase
  const admin = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), releaseKeys, trustedModuleKeys: [] })
  const config = (dir: string | null, preset: 'website' | 'shop' | 'bookings' | 'bare' | null = null) => ({ catalogue: dir, preset })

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

  it('shows the presets with the fetch address in plain words, and null once the step is done', async () => {
    const dir = await mirror()
    try {
      const overview = await firstRunOverview(admin(), config(dir))
      expect(overview).not.toBeNull()
      expect(overview!.catalogue).toEqual({ kind: 'folder', label: dir })
      expect(overview!.presets.map(f => [f.id, !!f.manifest, f.bare])).toEqual([
        ['website', true, false], ['shop', false, false], ['bookings', false, false], ['bare', false, true]
      ])
      expect(overview!.languages.map(l => l.code)).toEqual(['en', 'nl'])
      // Gone through: the overview answers null.
      await chooseFirstRun(admin(), { language: 'en', preset: 'bare' }, config(dir))
      expect(await firstRunOverview(admin(), config(dir))).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('sets the language first, then installs the preset, and marks the step done', async () => {
    const dir = await mirror()
    try {
      const result = await chooseFirstRun(admin(), { language: 'en', preset: 'website', sampleContent: false }, config(dir))
      expect(result.preset).toBe('website')
      expect(result.language).toBe('en')
      expect(result.installed).toEqual([{ name: 'leaflets', version: '1.2.0', signer: 'main' }])
      expect(result.restartRequestedAt).not.toBeNull()
      // The language was set before the package went on: the settings read English already.
      expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('en')
      const audits = await test.owner.select({ action: tables.auditLog.action, meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.preset'))
      expect(audits).toContainEqual(expect.objectContaining({ meta: expect.objectContaining({ firstRun: true, language: 'en' }) }))
      // A second choice is refused: the step is closed.
      await expect(chooseFirstRun(admin(), { language: 'nl', preset: 'bare' }, config(dir))).rejects.toMatchObject({ code: 'CONFLICT' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('the bare preset sets only the language and fetches nothing', async () => {
    const result = await chooseFirstRun(admin(), { language: 'nl', preset: 'bare' }, config(null))
    expect(result).toMatchObject({ preset: 'bare', language: 'nl', installed: [], switchedOn: [], restartRequestedAt: null })
    expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('nl')
    expect(await test.owner.$count(tables.modulePackages)).toBe(0)
  })

  it('SHADE_PRESET makes the choice at the owner’s first sign-in, in the preset’s language, never with sample content', async () => {
    const dir = await mirror()
    try {
      const result = await applyConfiguredPreset(admin(), config(dir, 'website'))
      expect(result).not.toBeNull()
      expect(result).toMatchObject({ preset: 'website', language: 'nl', sampleContent: false })
      expect(result!.installed).toEqual([{ name: 'leaflets', version: '1.2.0', signer: 'main' }])
      // The preset manifest's language was set first (it says nl), before the package went on.
      expect((await readSiteSettings(testContext(test.db))).languages.default).toBe('nl')
      // Already set up now: it does nothing.
      expect(await applyConfiguredPreset(admin(), config(dir, 'website'))).toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('SHADE_PRESET blank means ask, and a preset the catalogue does not ship changes nothing', async () => {
    const dir = await mirror()
    try {
      expect(await applyConfiguredPreset(admin(), config(dir, null))).toBeNull()
      // shop ships no manifest yet (RS8): logged, nothing installed, the step still open.
      expect(await applyConfiguredPreset(admin(), config(dir, 'shop'))).toBeNull()
      expect(await test.owner.$count(tables.modulePackages)).toBe(0)
      expect(await firstRunOverview(admin(), config(dir))).not.toBeNull()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
