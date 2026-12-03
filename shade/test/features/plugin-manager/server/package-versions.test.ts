import { fileURLToPath } from 'node:url'
import { eq, sql } from 'drizzle-orm'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as tables from '../../../../exports/tables-all.ts'
import { keptPackageSwitch, listPluginPackages, packageJournal, stagedToSwitchIn, switchInStagedPackages, switchToKeptPackage, type PackageTrustSettings } from '../../../../features/plugin-manager/server/package-versions.ts'
import { inspectPluginPackages, installPluginPackage, installPluginPackages, removePluginPackage } from '../../../../features/plugin-manager/server/packages.ts'
import { generatePluginKeys } from '../../../../features/plugin-manager/server/signatures.ts'
import type { PackageConsentInput } from '../../../../features/plugin-manager/shared/capabilities.ts'
import { asPlugin, openStep, type ServiceContext } from '../../../../kernel/context.ts'
import { hasCapability } from '../../../../features/plugin-manager/server/capabilities.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { buildPluginPackage, signPluginPackage, type PluginPackage } from '../../../../plugin-sdk/tools/package.ts'
import { testContext } from '../../../testing/context.ts'

/*
 * A plugin's other versions (decision 0004 point 6, batch UP2): a package staged for a later SHADE and switched in at its
 * start, several packages under one consent, and switching back (or forward) to the version kept while its data fits.
 */

const probe = fileURLToPath(new URL('../../../testing/fixtures/plugins/dev-probe', import.meta.url))

describe('plugin updates (batch UP2)', () => {
  let test: TestDatabase
  let pkg: PluginPackage
  const keys = generatePluginKeys()
  const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
  const settings: PackageTrustSettings = { trustedKeys: trusted, approvalsOn: false }
  const memberId = '00000000-0000-4000-8000-0000000000a1'

  const ctx = (role: 'admin' | 'editor' = 'admin'): ServiceContext => testContext(test.db, {
    actor: { id: memberId, role, name: 'Ada' },
    trustedPluginKeys: trusted
  })
  const signed = (changes: Partial<PluginPackage> = {}) => signPluginPackage({ ...pkg, ...changes }, keys.privateKeyPem, 'rg-digital')
  const http: PackageConsentInput = { capabilities: { http: { on: true } } }
  const trusting = (accepted?: PackageConsentInput) => ({ acceptTrusted: true as const, ...(accepted ? { accepted } : {}) })
  const installed = async () => (await test.db.select({ name: tables.pluginPackages.name, version: tables.pluginPackages.version }).from(tables.pluginPackages).orderBy(tables.pluginPackages.name))
  const states = async () => (await test.db.select({ capability: tables.pluginCapabilities.capability, state: tables.pluginCapabilities.state, agreedBy: tables.pluginCapabilities.agreedBy }).from(tables.pluginCapabilities))

  beforeAll(async () => {
    pkg = await buildPluginPackage(probe)
  }, 60_000)
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.insert(tables.teamMembers).values({ id: memberId, email: 'ada@example.org', name: 'Ada', role: 'admin' })
  })
  afterEach(async () => {
    await test.drop()
  })

  describe('a package made for a later SHADE', () => {
    it('is staged as an update: the installed version stays, and the Plugins screen shows what waits for which SHADE', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      const summary = await installPluginPackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting())
      expect(summary).toMatchObject({ staged: true, previousVersion: '0.0.1', version: '0.0.2' })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect((await listPluginPackages(ctx(), { 'dev-probe': '0.0.1' }, {}, settings)).packages[0]).toMatchObject({ version: '0.0.1', active: true, staged: { version: '0.0.2', shade: '^99.0.0' } })
      const [audit] = await test.db.select().from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.stage'))
      expect(audit).toMatchObject({ summary: 'Staged the dev-probe package 0.0.2 (trusted, signed by rg-digital), for SHADE ^99.0.0', meta: { shade: '^99.0.0' } })
      // Not this SHADE's to switch in.
      expect(await stagedToSwitchIn(test.db)).toEqual([])
      expect(await switchInStagedPackages(test.db)).toEqual({ switched: [], dropped: [] })
    })

    it('is refused for a plugin that is not installed: it is installed once SHADE runs a version it fits', async () => {
      await expect(installPluginPackage(ctx(), signed({ shade: '^99.0.0' }), trusting(http))).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await test.db.$count(tables.pluginStagedPackages)).toBe(0)
    })

    it('switches in at the start of a SHADE it fits: the installed version is kept, and what was agreed to is recorded', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await installPluginPackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting())
      // SHADE moved on to a version the staged package fits (its range as the running SHADE reads it).
      await test.db.execute(sql`update plugin_staged_packages set package = jsonb_set(package, '{shade}', '"*"')`)
      expect(await stagedToSwitchIn(test.db)).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      expect(await switchInStagedPackages(test.db)).toEqual({ switched: [{ name: 'dev-probe', from: '0.0.1', to: '0.0.2' }], dropped: [] })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      expect(await test.db.$count(tables.pluginStagedPackages)).toBe(0)
      expect(await states()).toEqual([{ capability: 'http', state: 'active', agreedBy: memberId }])
      expect(await test.db.select({ version: tables.pluginPreviousPackages.version }).from(tables.pluginPreviousPackages)).toEqual([{ version: '0.0.1' }])
    })

    it('is dropped at the start, saying why, when what was agreed to no longer covers it', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await installPluginPackage(ctx(), signed({ version: '0.0.2', shade: '^99.0.0' }), trusting())
      await test.db.execute(sql`update plugin_staged_packages set package = jsonb_set(package, '{shade}', '"*"')`)
      // The installed version's states lost meanwhile: the staged one's http asks again, and nothing agreed to it.
      await test.db.delete(tables.pluginCapabilities)
      await test.db.update(tables.pluginPackages).set({ package: { ...signed(), capabilities: {} } as never })
      const result = await switchInStagedPackages(test.db)
      expect(result.switched).toEqual([])
      expect(result.dropped).toEqual([{ name: 'dev-probe', version: '0.0.2', problem: expect.stringContaining('http') }])
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect(await test.db.$count(tables.pluginStagedPackages)).toBe(0)
    })

    it('goes when the plugin is updated or removed meanwhile: it was agreed to against the version replaced', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await installPluginPackage(ctx(), signed({ version: '0.0.3', shade: '^99.0.0' }), trusting())
      await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())
      expect(await test.db.$count(tables.pluginStagedPackages)).toBe(0)
      await installPluginPackage(ctx(), signed({ version: '0.0.3', shade: '^99.0.0' }), trusting())
      await removePluginPackage(ctx(), 'dev-probe')
      expect(await test.db.$count(tables.pluginStagedPackages)).toBe(0)
      expect(await test.db.$count(tables.pluginPreviousPackages)).toBe(0)
    })
  })

  describe('several packages at once', () => {
    const helper = () => signed({ name: 'dev-probe-helper', version: '1.0.0', requires: { 'dev-probe': '^0.0.2' } })

    it('checks each with the others in place: one may require another\'s new version, installed together', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      // Alone, the helper requires a version that is not installed.
      await expect(inspectPluginPackages(ctx(), [helper()])).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringContaining('requires dev-probe ^0.0.2') })
      const summaries = await inspectPluginPackages(ctx(), [signed({ version: '0.0.2' }), helper()])
      expect(summaries.map(summary => [summary.name, summary.previousVersion])).toEqual([['dev-probe', '0.0.1'], ['dev-probe-helper', null]])
      await installPluginPackages(ctx(), { acceptTrusted: true, packages: [{ file: signed({ version: '0.0.2' }) }, { file: helper(), accepted: http }] })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }, { name: 'dev-probe-helper', version: '1.0.0' }])
      const audit = await test.db.select({ summary: tables.auditLog.summary, meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.install'))
      expect(audit.at(-1)).toMatchObject({ summary: 'Installed the dev-probe-helper package 1.0.0 (trusted, signed by rg-digital)', meta: { with: ['dev-probe'] } })
    })

    it('stores all or none: one without consent stores nothing, and two of one plugin are refused', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await expect(installPluginPackages(ctx(), { acceptTrusted: true, packages: [{ file: signed({ version: '0.0.2' }) }, { file: helper() }] })).rejects.toMatchObject({ code: 'VALIDATION' })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      await expect(inspectPluginPackages(ctx(), [signed({ version: '0.0.2' }), signed({ version: '0.0.3' })])).rejects.toMatchObject({ code: 'VALIDATION', message: 'Two packages of dev-probe in one upload: choose one' })
      await expect(inspectPluginPackages(ctx('editor'), [signed()])).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
  })

  describe('the kept version', () => {
    /** Installs 0.0.1 and updates it to 0.0.2, which keeps 0.0.1. */
    const updated = async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())
    }

    it('reads the plugin again in the request that switches it, which kept what it read before (decision 0019 point 8.3)', async () => {
      await updated()
      const request = openStep(ctx())
      const probe = asPlugin(request, 'dev-probe')
      const statements = async (work: () => Promise<unknown>) => {
        const seen: string[] = []
        const client = test.db.$client as unknown as { options: { debug?: (connection: number, query: string) => void } }
        client.options.debug = (_connection, query) => void seen.push(query)
        try {
          await work()
        } finally {
          client.options.debug = undefined
        }
        return seen.length
      }
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(1)
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(0)
      await switchToKeptPackage(request, 'dev-probe', {}, settings)
      expect(await statements(() => hasCapability(probe, 'http'))).toBe(1)
      expect(await hasCapability(probe, 'http')).toBe(true)
    })

    it('switches back while its data fits, restoring its states, then forward again with the same checks', async () => {
      await updated()
      expect((await listPluginPackages(ctx(), {}, {}, settings)).packages[0]).toMatchObject({ version: '0.0.2', kept: { version: '0.0.1', direction: 'back', problem: null } })
      expect(await keptPackageSwitch(ctx(), 'dev-probe', settings)).toMatchObject({ version: '0.0.1', direction: 'back', problem: null, restores: true, summary: null })
      expect(await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).toMatchObject({ version: '0.0.1', direction: 'back', restores: true })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.1' }])
      expect((await states()).map(({ capability, state }) => ({ capability, state }))).toEqual([{ capability: 'http', state: 'active' }])
      // The newer one is kept now, to go forward again without an upload.
      expect((await listPluginPackages(ctx(), {}, {}, settings)).packages[0]).toMatchObject({ version: '0.0.1', kept: { version: '0.0.2', direction: 'forward', problem: null } })
      await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      const audit = await test.db.select({ summary: tables.auditLog.summary }).from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.switch-version'))
      expect(audit.map(entry => entry.summary)).toEqual(['Switched the dev-probe package back from 0.0.2 to 0.0.1', 'Switched the dev-probe package forward from 0.0.1 to 0.0.2'])
    })

    it('refuses while the installed version changed tables the kept one doesn\'t know', async () => {
      await updated()
      await test.owner.execute(sql`create schema if not exists drizzle`)
      await test.owner.execute(sql`create table drizzle.__drizzle_migrations_dev_probe (id serial primary key, hash text not null, created_at bigint)`)
      await test.db.execute(sql`insert into drizzle.__drizzle_migrations_dev_probe (hash, created_at) values ('x', 1700000000000)`)
      const problem = 'The dev-probe plugin can\'t switch to 0.0.1: 0.0.2 changed the plugin\'s tables in a migration 0.0.1 doesn\'t have'
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'CONFLICT', message: problem })
      expect(await installed()).toEqual([{ name: 'dev-probe', version: '0.0.2' }])
      // A kept package that carries that migration fits.
      const journal = { 'migrations/meta/_journal.json': JSON.stringify({ entries: [{ tag: '0000_x', when: 1700000000000 }] }) }
      expect(packageJournal(signed({ files: { ...pkg.files, ...journal } }))).toEqual([{ tag: '0000_x', when: 1700000000000 }])
    })

    it('refuses once a data migration of the plugin ran since the installed version was', async () => {
      await updated()
      await test.db.insert(tables.dataMigrationsTable).values({ id: 'dev-probe:reshape', version: 1, state: 'done', batches: 2, finishedAt: new Date() })
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('reshaped stored data since it was installed (dev-probe:reshape)') })
    })

    it('refuses a kept package that no longer checks out: its key no longer trusted', async () => {
      await updated()
      const other = { trustedKeys: [{ name: 'someone', publicKey: generatePluginKeys().publicKey }], approvalsOn: false }
      expect((await keptPackageSwitch(ctx(), 'dev-probe', other)).problem).toMatch(/a key this instance does not trust/)
      await expect(switchToKeptPackage(ctx(), 'dev-probe', {}, other)).rejects.toMatchObject({ code: 'CONFLICT' })
    })

    it('asks for consent when its states can\'t be restored as they were', async () => {
      await updated()
      await test.db.update(tables.pluginPreviousPackages).set({ capabilities: [] })
      const view = await keptPackageSwitch(ctx(), 'dev-probe', settings)
      expect(view).toMatchObject({ restores: false, summary: { name: 'dev-probe', version: '0.0.1' } })
      // Against the installed version nothing asks again, so the consent screen's empty answer is enough.
      expect(await switchToKeptPackage(ctx(), 'dev-probe', {}, settings)).toMatchObject({ restores: false })
      expect((await states()).map(({ capability, state }) => ({ capability, state }))).toEqual([{ capability: 'http', state: 'active' }])
      const [audit] = await test.db.select({ meta: tables.auditLog.meta }).from(tables.auditLog).where(eq(tables.auditLog.action, 'plugins.switch-version'))
      expect(audit?.meta).toMatchObject({ states: 'consented' })
    })

    it('is for admins, and NOT_FOUND without a kept version', async () => {
      await installPluginPackage(ctx(), signed(), trusting(http))
      await expect(keptPackageSwitch(ctx(), 'dev-probe', settings)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())
      await expect(switchToKeptPackage(ctx('editor'), 'dev-probe', {}, settings)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // The same version again keeps what was kept.
      await installPluginPackage(ctx(), signed({ version: '0.0.2' }), trusting())
      expect(await test.db.select({ version: tables.pluginPreviousPackages.version }).from(tables.pluginPreviousPackages)).toEqual([{ version: '0.0.1' }])
    })
  })
})
