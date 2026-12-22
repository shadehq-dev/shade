import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../../exports/tables-all.ts'
import { keptPackageSwitch, listModulePackages, packageJournal, stagedToSwitchIn, switchInStagedPackages, switchToKeptPackage, type PackageTrustSettings } from '../../../../../modules/packages/packages/server/package-versions.ts'
import { inspectModulePackages, installModulePackage, installModulePackages, removeModulePackage } from '../../../../../modules/packages/packages/server/packages.ts'
import { generateModuleKeys } from '../../../../../modules/packages/packages/server/signatures.ts'
import type { PackageConsentInput } from '../../../../../modules/packages/packages/shared/capabilities.ts'
import { asModule, openStep, type ServiceContext } from '../../../../../kernel/context.ts'
import { hasCapability } from '../../../../../modules/packages/packages/server/capabilities.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { buildModulePackage, signModulePackage, type ModulePackage } from '../../../../../module-sdk/tools/package.ts'
import { testContext } from '../../../../testing/context.ts'
import { statementsOf } from '../../../../testing/statements.ts'

/*
 * A module's other versions (decision 0004 point 6, batch UP2): a package staged for a later SHADE and switched in at its
 * start, several packages under one consent, and switching back (or forward) to the version kept while its data fits.
 */

const probe = fileURLToPath(new URL('../../../../testing/fixtures/modules/dev-probe', import.meta.url))

describe('plugin updates (batch UP2)', () => {
  let test: TestDatabase
  let manifest: ModulePackage
  let files: Map<string, Buffer>
  const keys = generateModuleKeys()
  const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
  const settings: PackageTrustSettings = { trustedKeys: trusted, approvalsOn: false }
  const memberId = '00000000-0000-4000-8000-0000000000a1'

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: { id: memberId, role, name: 'Ada' },
    trustedModuleKeys: trusted
  })
  const signed = (changes: Partial<ModulePackage> = {}) => signModulePackage({ ...manifest, ...changes }, keys.privateKeyPem, 'rg-digital')
  const http: PackageConsentInput = { capabilities: { http: { on: true } } }
  const trusting = (accepted?: PackageConsentInput) => ({ acceptTrusted: true as const, ...(accepted ? { accepted } : {}) })
  const installed = async () => (await test.owner.select({ name: tables.modulePackages.name, version: tables.modulePackages.version }).from(tables.modulePackages).orderBy(tables.modulePackages.name))
  const states = async () => (await test.owner.select({ capability: tables.moduleCapabilities.capability, state: tables.moduleCapabilities.state, agreedBy: tables.moduleCapabilities.agreedBy }).from(tables.moduleCapabilities))

  beforeAll(async () => {
    const built = await buildModulePackage(probe)
    manifest = built.manifest
    files = built.files
  }, 60_000)
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.owner.insert(tables.teamMembers).values({ id: memberId, email: 'ada@example.org', name: 'Ada', role: 'admin' })
  })
  afterEach(async () => {
    await test.drop()
  })

  describe('a package made for a later SHADE', () => {
    it('is staged as an update: the installed version stays, and the Modules screen shows what waits for which SHADE', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      const summary = await installModulePackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting(), files)
      expect(summary).toMatchObject({ staged: true, previousVersion: '0.0.1', version: '0.0.2' })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect((await listModulePackages(ctx(), { 'dev-probe': '0.0.1' }, {}, settings)).packages[0]).toMatchObject({ version: '0.0.1', active: true, staged: { version: '0.0.2', shade: '^99.0.0' } })
      const [audit] = await test.owner.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.stage'))
      expect(audit).toMatchObject({ summary: 'Staged the dev-probe package 0.0.2 (trusted, signed by rg-digital), for SHADE ^99.0.0', meta: { shade: '^99.0.0' } })
      // Not this SHADE's to switch in.
      expect(await stagedToSwitchIn(test)).toEqual([])
      expect(await switchInStagedPackages(ctx())).toEqual({ switched: [], dropped: [] })
    })

    it('is refused for a module that is not installed: it is installed once SHADE runs a version it fits', async () => {
      await expect(installModulePackage(ctx(), signed({ shade: '^99.0.0' }), trusting(http), files)).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await test.owner.$count(tables.moduleStagedPackages)).toBe(0)
    })

    it('switches in at the start of a SHADE it fits: the installed version is kept, and what was agreed to is recorded', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await installModulePackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting(), files)
      // SHADE moved on to a version the staged package fits (its range as the running SHADE reads it).
      await test.owner.execute(sql`update module_staged_packages set package = jsonb_set(package, '{shade}', '"*"')`)
      expect(await stagedToSwitchIn(test)).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      expect(await switchInStagedPackages(ctx())).toEqual({ switched: [{ name: 'dev-probe', from: '0.0.1', to: '0.0.2' }], dropped: [] })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      expect(await test.owner.$count(tables.moduleStagedPackages)).toBe(0)
      expect(await states()).toEqual([{ capability: 'http', state: 'active', agreedBy: memberId }])
      expect(await test.owner.select({ version: tables.modulePreviousPackages.version }).from(tables.modulePreviousPackages)).toEqual([{ version: '0.0.1' }])
    })

    it('is dropped at the start, saying why, when what was agreed to no longer covers it', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await installModulePackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting(), files)
      await test.owner.execute(sql`update module_staged_packages set package = jsonb_set(package, '{shade}', '"*"')`)
      // The installed version's states lost meanwhile: the staged one's http asks again, and nothing agreed to it.
      await test.owner.delete(tables.moduleCapabilities)
      await test.owner.update(tables.modulePackages).set({ package: { ...signed(), capabilities: {} } as never })
      const result = await switchInStagedPackages(ctx())
      expect(result.switched).toEqual([])
      expect(result.dropped).toEqual([{ name: 'dev-probe', version: '0.0.2', problem: expect.stringContaining('http') }])
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect(await test.owner.$count(tables.moduleStagedPackages)).toBe(0)
    })

    it('goes when the module is updated or removed meanwhile: it was agreed to against the version replaced', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await installModulePackage(ctx(), signed({ version: '0.0.3', shade: '^99.0.0' }), trusting(), files)
      await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)
      expect(await test.owner.$count(tables.moduleStagedPackages)).toBe(0)
      await installModulePackage(ctx(), signed({ version: '0.0.3', shade: '^99.0.0' }), trusting(), files)
      await removeModulePackage(ctx(), 'dev-probe')
      expect(await test.owner.$count(tables.moduleStagedPackages)).toBe(0)
      expect(await test.owner.$count(tables.modulePreviousPackages)).toBe(0)
    })
  })

  describe('several packages at once', () => {
    const helper = () => signed({ name: 'dev-probe-helper', version: '1.0.0', requires: { 'dev-probe': '^0.0.2' } })

    it('checks each with the others in place: one may require another\'s new version, installed together', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      // Alone, the helper requires a version that is not installed.
      await expect(inspectModulePackages(ctx(), [helper()], [files])).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('requires dev-probe ^0.0.2') })
      const summaries = await inspectModulePackages(ctx(), [signed({ version: '0.0.2' }), helper()], [files, files])
      expect(summaries.map(summary => [summary.name, summary.previousVersion])).toEqual([['dev-probe', '0.0.1'], ['dev-probe-helper', null]])
      await installModulePackages(ctx(), { acceptTrusted: true, packages: [{ file: signed({ version: '0.0.2' }) }, { file: helper(), accepted: http }] }, [files, files])
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }, { name: 'dev-probe-helper', version: '1.0.0' }])
      const audit = await test.owner.select({ summary: tables.auditLog.summary, meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.install'))
      expect(audit.at(-1)).toMatchObject({ summary: 'Installed the dev-probe-helper package 1.0.0 (trusted, signed by rg-digital)', meta: { with: ['dev-probe'] } })
    })

    it('stores all or none: one without consent stores nothing, and two of one module are refused', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await expect(installModulePackages(ctx(), { acceptTrusted: true, packages: [{ file: signed({ version: '0.0.2' }) }, { file: helper() }] }, [files, files])).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      await expect(inspectModulePackages(ctx(), [signed({ version: '0.0.2' }), signed({ version: '0.0.3' })], [files, files])).rejects.toMatchObject({ code: 'VALIDATION', message: 'Two packages of dev-probe in one upload: choose one' })
      await expect(inspectModulePackages(ctx('editor'), [signed()], [files])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
  })

  describe('the kept version', () => {
    /** Installs 0.0.1 and updates it to 0.0.2, which keeps 0.0.1. */
    const updated = async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)
    }

    it('reads the module again in the request that switches it, which kept what it read before (decision 0019 point 8.3)', async () => {
      await updated()
      const request = openStep(ctx())
      const probe = asModule(request, 'dev-probe')
      const statements = async (work: () => Promise<unknown>) => (await statementsOf(test.db, work)).length
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(1)
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(0)
      await switchToKeptPackage(request, 'dev-probe', {}, settings)
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(1)
      expect(await hasCapability(probe, 'http')).toBe(true)
    })

    it('switches back while its data fits, restoring its states, then forward again with the same checks', async () => {
      await updated()
      expect((await listModulePackages(ctx(), {}, {}, settings)).packages[0]).toMatchObject({ version: '0.0.2', kept: { version: '0.0.1', direction: 'back', problem: null } })
      expect(await keptPackageSwitch(ctx(), 'dev-probe', settings)).toMatchObject({ version: '0.0.1', direction: 'back', problem: null, restores: true, summary: null })
      expect(await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).toMatchObject({ version: '0.0.1', direction: 'back', restores: true })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect((await states()).map(({ capability, state }) => ({ capability, state }))).toEqual([{ capability: 'http', state: 'active' }])
      // The newer one is kept now, to go forward again without an upload.
      expect((await listModulePackages(ctx(), {}, {}, settings)).packages[0]).toMatchObject({ version: '0.0.1', kept: { version: '0.0.2', direction: 'forward', problem: null } })
      await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      const audit = await test.owner.select({ summary: tables.auditLog.summary }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.switch-version'))
      expect(audit.map(entry => entry.summary)).toEqual(['Switched the dev-probe package back from 0.0.2 to 0.0.1', 'Switched the dev-probe package forward from 0.0.1 to 0.0.2'])
    })

    it('refuses while the installed version changed tables the kept one doesn\'t know', async () => {
      await updated()
      await test.owner.execute(sql`create schema if not exists drizzle`)
      await test.owner.execute(sql`create table drizzle.__drizzle_migrations_dev_probe (id serial primary key, hash text not null, created_at bigint)`)
      await test.owner.execute(sql`insert into drizzle.__drizzle_migrations_dev_probe (hash, created_at) values ('x', 1700000000000)`)
      const problem = 'The dev-probe module can\'t switch to 0.0.1: 0.0.2 changed the module\'s tables in a migration 0.0.1 doesn\'t have'
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'CONFLICT', message: problem })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      // A kept package that carries that migration fits.
      const journal = { 'migrations/meta/_journal.json': Buffer.from(JSON.stringify({ entries: [{ tag: '0000_x', when: 1700000000000 }] }), 'utf8') }
      expect(packageJournal({ ...Object.fromEntries(files), ...journal })).toEqual([{ tag: '0000_x', when: 1700000000000 }])
    })

    it('refuses once a data migration of the module ran since the installed version was', async () => {
      await updated()
      await test.owner.insert(tables.dataMigrationsTable).values({ id: 'dev-probe:reshape', version: 1, state: 'done', batches: 2, finishedAt: new Date() })
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('reshaped stored data since it was installed (dev-probe:reshape)') })
    })

    it('refuses a kept package that no longer checks out: its key no longer trusted', async () => {
      await updated()
      const other = { trustedKeys: [{ name: 'someone', publicKey: generateModuleKeys().publicKey }], approvalsOn: false }
      expect((await keptPackageSwitch(ctx(), 'dev-probe', other)).problem).toMatch(/a key this instance does not trust/)
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, other)).rejects.toMatchObject({ code: 'CONFLICT' })
    })

    it('asks for consent when its states can\'t be restored as they were', async () => {
      await updated()
      await test.owner.update(tables.modulePreviousPackages).set({ capabilities: [] })
      const view = await keptPackageSwitch(ctx(), 'dev-probe', settings)
      expect(view).toMatchObject({ restores: false, summary: { name: 'dev-probe', version: '0.0.1' } })
      // Against the installed version nothing asks again, so the consent screen's empty answer is enough.
      expect(await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).toMatchObject({ restores: false })
      expect((await states()).map(({ capability, state }) => ({ capability, state }))).toEqual([{ capability: 'http', state: 'active' }])
      const [audit] = await test.owner.select({ meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.switch-version'))
      expect(audit?.meta).toMatchObject({ states: 'consented' })
    })

    it('is for admins, and NOT_FOUND without a kept version', async () => {
      await installModulePackage(ctx(), signed(), trusting(http), files)
      await expect(keptPackageSwitch(ctx(), 'dev-probe', settings)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)
      await expect(switchToKeptPackage(ctx('editor'), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // The same version again keeps what was kept.
      await installModulePackage(ctx(), signed({ version: '0.0.2' }), trusting(), files)
      expect(await test.owner.select({ version: tables.modulePreviousPackages.version }).from(tables.modulePreviousPackages)).toEqual([{ version: '0.0.1' }])
    })
  })
})
