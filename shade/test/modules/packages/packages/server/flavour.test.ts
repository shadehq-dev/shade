import '../../../../../exports/register-modules.ts'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'

import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import { defineModule, loadModules, setInstalledModuleSwitch } from '../../../../../kernel/modules/index.ts'
import { isModuleOn } from '../../../../../kernel/module-switch.ts'
import { resetPermissions } from '../../../../../kernel/permissions.ts'
import { packageHash } from '../../../../../kernel/modules/signing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { installFlavour } from '../../../../../modules/packages/packages/server/flavour.ts'
import { generateModuleKeys, signModuleFile } from '../../../../../modules/packages/packages/server/signatures.ts'
import { refreshInstalledModuleSwitch } from '../../../../../modules/packages/packages/server/modules.ts'
import { flavourPath, packagePath } from '../../../../../modules/packages/packages/shared/flavour.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * The flavour install pipeline (decision 0019 points 5.5 and 15.7, batch RS6c), against a local mirror (a folder) and a
 * fake address server (the outbound guard's `send` seam): the website flavour fetches the signed index and its signed
 * list, installs the packages the list names in its order through the upload's path, switches the list's modules on,
 * and asks for a restart. A package failing its check stops the install with nothing half-installed; a list with a
 * bad signature, a version the index doesn't hold or a closure that differs is refused before any package is fetched;
 * the bare flavour calls nothing. The fixtures are signed by the test release key exactly as the release job's dry
 * run signs them, and the instance accepts the list.
 */

// The test release key: the release job's stand-in (a dry run signs with a test key, question 3 of the RS6 split).
const main = generateModuleKeys()
const operator = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

// The flavour's modules, loaded as the API would load the installed packages at start.
const leafletsModule = defineModule({ name: 'leaflets', version: '1.2.0', description: 'The leaflets module.' })
const signupsModule = defineModule({ name: 'signups', version: '1.0.3', description: 'Sign-up forms.', requires: { leaflets: '^1.0.0' } })

const pkg = (name: string, version: string, requires?: Record<string, string>) => ({
  format: 2, kind: 'package', name, version, shade: '*', description: `The ${name} module.`,
  ...(requires ? { requires } : {}), capabilities: {}, uses: [], adminPlaces: {}, files: { 'module.mjs': 'export default {}' }
})
const signedLeaflets = signModuleFile(pkg('leaflets', '1.2.0'), main.privateKeyPem, 'main')
const signedSignups = signModuleFile(pkg('signups', '1.0.3', { leaflets: '^1.0.0' }), main.privateKeyPem, 'main')

const manifest = {
  id: 'website',
  title: { en: 'A website' },
  language: 'en',
  starter: 'owner',
  sampleContent: false,
  modules: ['search'],
  packages: [{ name: 'leaflets', range: '^1.0.0' }, { name: 'signups', range: '^1.0.0' }]
}

const indexFile = () => signModuleFile({
  kind: 'index',
  sequence: 7,
  date: '2026-12-16',
  packages: [
    { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets), shade: '*', signer: 'main' },
    { name: 'signups', version: '1.0.3', sha256: packageHash(signedSignups), shade: '*', signer: 'main' }
  ],
  flavours: [manifest]
}, main.privateKeyPem, 'main')

const listFile = (modules: unknown[] = [
  { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) },
  { name: 'signups', version: '1.0.3', sha256: packageHash(signedSignups), requires: ['leaflets'] },
  { name: 'search' }
], signer: { privateKeyPem: string, id: string } = { privateKeyPem: main.privateKeyPem, id: 'main' }) =>
  signModuleFile({ kind: 'flavour', id: 'website', sequence: 3, date: '2026-12-16', modules }, signer.privateKeyPem, signer.id)

const LEAFLETS_FILE = packagePath('leaflets', '1.2.0')
const SIGNUPS_FILE = packagePath('signups', '1.0.3')
const FLAVOUR_FILE = flavourPath('website')

/** A local mirror holding the signed files at the fixed paths. */
async function mirror(files: { index?: unknown, list?: unknown, packages?: Record<string, unknown> } = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'shade-flavour-'))
  await mkdir(join(dir, 'flavours'))
  await mkdir(join(dir, 'packages'))
  await writeFile(join(dir, 'index.json'), JSON.stringify(files.index ?? indexFile()))
  await writeFile(join(dir, FLAVOUR_FILE), JSON.stringify(files.list ?? listFile()))
  for (const [name, file] of Object.entries(files.packages ?? { [LEAFLETS_FILE]: signedLeaflets, [SIGNUPS_FILE]: signedSignups })) {
    await writeFile(join(dir, name), JSON.stringify(file))
  }
  return dir
}

/** A fake address server behind the outbound guard's `send` seam: every call recorded, the mirror's files answered. */
function fakeServer(files: Record<string, unknown>) {
  const calls: { url: string, headers: Record<string, string> }[] = []
  const seams = {
    resolve: async () => ['93.184.216.34'],
    send: async (url: URL, request: { headers: Headers }) => {
      calls.push({ url: url.pathname + url.search, headers: Object.fromEntries(request.headers.entries()) })
      const body = files[url.pathname]
      return new Response(body === undefined ? 'not found' : JSON.stringify(body), { status: body === undefined ? 404 : 200 })
    }
  }
  return { calls, seams }
}

describe('the flavour install pipeline (batch RS6c)', () => {
  let test: TestDatabase
  const admin = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), releaseKeys, trustedModuleKeys: [] })

  beforeAll(async () => {
    test = await createTestDatabase()
    await loadModules([leafletsModule, signupsModule], { db: test.db, migrate: false, modulesDir: '.' })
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
    await refreshInstalledModuleSwitch(test)
  })

  it('installs the website flavour from a local mirror: the packages in the list’s order, the modules on, a restart', async () => {
    const dir = await mirror()
    try {
      const report = await installFlavour(admin(), { flavour: 'website' }, { catalogue: dir })
      expect(report.flavour).toBe('website')
      expect(report.index).toEqual({ sequence: 7, date: '2026-12-16', signedBy: 'main' })
      expect(report.installed).toEqual([{ name: 'leaflets', version: '1.2.0', signer: 'main' }, { name: 'signups', version: '1.0.3', signer: 'main' }])
      expect(report.switchedOn).toEqual(['leaflets', 'signups', 'search'])
      expect(report.restartRequestedAt).not.toBeNull()
      // Each package went through the upload's path: stored, signed by the release key, kept as official.
      const rows = await test.owner.select().from(tables.modulePackages).orderBy(tables.modulePackages.name)
      expect(rows.map(row => [row.name, row.version, row.signer])).toEqual([['leaflets', '1.2.0', 'official'], ['signups', '1.0.3', 'official']])
      // The list's modules are on (search is on by default, so its row is not written); the restart is asked for.
      const switches = await test.owner.select().from(tables.modules).orderBy(tables.modules.name)
      expect(switches.map(row => [row.name, row.enabled])).toEqual([['leaflets', true], ['signups', true]])
      expect(isModuleOn('search')).toBe(true)
      expect(await test.owner.$count(tables.instanceRestarts)).toBe(1)
      const audits = await test.owner.select({ action: tables.auditLog.action }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.flavour'))
      expect(audits).toHaveLength(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fetches an address catalogue at exactly the fixed paths, with no query and no header naming the instance', async () => {
    const { calls, seams } = fakeServer({
      '/index.json': indexFile(),
      [`/${FLAVOUR_FILE}`]: listFile(),
      [`/${LEAFLETS_FILE}`]: signedLeaflets,
      [`/${SIGNUPS_FILE}`]: signedSignups
    })
    const report = await installFlavour(admin(), { flavour: 'website' }, { catalogue: 'https://catalogue.example.test' }, { seams })
    expect(report.installed.map(item => item.name)).toEqual(['leaflets', 'signups'])
    expect(calls.map(call => call.url)).toEqual(['/index.json', `/${FLAVOUR_FILE}`, `/${LEAFLETS_FILE}`, `/${SIGNUPS_FILE}`])
    for (const call of calls) expect(Object.keys(call.headers)).toEqual(['accept'])
  })

  it('the bare flavour installs and switches nothing and makes no outbound call', async () => {
    const { calls, seams } = fakeServer({})
    const report = await installFlavour(admin(), { flavour: 'bare' }, { catalogue: 'https://catalogue.example.test' }, { seams })
    expect(report).toEqual({ flavour: 'bare', index: null, installed: [], switchedOn: [], restartRequestedAt: null })
    expect(calls).toEqual([])
    expect(await test.owner.$count(tables.modulePackages)).toBe(0)
    expect(await test.owner.$count(tables.instanceRestarts)).toBe(0)
  })

  it('a package failing its hash stops the install: the failing one is not installed, the ones before it went on', async () => {
    const tampered = { ...signedSignups, description: 'Changed after the index was written' }
    const dir = await mirror({ packages: { [LEAFLETS_FILE]: signedLeaflets, [SIGNUPS_FILE]: tampered } })
    try {
      await expect(installFlavour(admin(), { flavour: 'website' }, { catalogue: dir })).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(installFlavour(admin(), { flavour: 'website' }, { catalogue: dir })).rejects.toThrow(/signups@1\.0\.3 failed its check: its hash .* Installed before it: leaflets@1\.2\.0/)
      const names = (await test.owner.select({ name: tables.modulePackages.name }).from(tables.modulePackages)).map(row => row.name)
      expect(names).toEqual(['leaflets'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('refuses a list with a bad signature, a version the index doesn’t hold, or a differing closure before any package is fetched', async () => {
    // Signed by the operator's key: only a release key signs a flavour list.
    const forgedList = listFile(undefined, { privateKeyPem: operator.privateKeyPem, id: 'rg-digital' })
    const { calls, seams } = fakeServer({
      '/index.json': indexFile(),
      [`/${FLAVOUR_FILE}`]: forgedList,
      [`/${LEAFLETS_FILE}`]: signedLeaflets
    })
    await expect(installFlavour(admin(), { flavour: 'website' }, { catalogue: 'https://catalogue.example.test' }, { seams })).rejects.toThrow(/not signed by a release key/)
    expect(calls.map(call => call.url)).toEqual(['/index.json', `/${FLAVOUR_FILE}`])
    expect(calls.some(call => call.url.startsWith('/packages/'))).toBe(false)
    // A version the index doesn't hold.
    const unknownVersion = listFile([
      { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) },
      { name: 'signups', version: '9.9.9', sha256: packageHash(signedSignups), requires: ['leaflets'] },
      { name: 'search' }
    ])
    const calls2: string[] = []
    const seams2 = {
      resolve: async () => ['93.184.216.34'],
      send: async (url: URL) => {
        calls2.push(url.pathname)
        return new Response(JSON.stringify(url.pathname === '/index.json' ? indexFile() : unknownVersion), { status: 200 })
      }
    }
    await expect(installFlavour(admin(), { flavour: 'website' }, { catalogue: 'https://catalogue.example.test' }, { seams: seams2 })).rejects.toThrow(/index holds no signups@9\.9\.9/)
    expect(calls2).toEqual(['/index.json', `/${FLAVOUR_FILE}`])
    // A closure that differs from the manifest's.
    const extra = listFile([
      { name: 'leaflets', version: '1.2.0', sha256: packageHash(signedLeaflets) },
      { name: 'signups', version: '1.0.3', sha256: packageHash(signedSignups), requires: ['leaflets'] },
      { name: 'search' },
      { name: 'extra', version: '1.0.0', sha256: packageHash(signedLeaflets) }
    ])
    const calls3: string[] = []
    const seams3 = {
      resolve: async () => ['93.184.216.34'],
      send: async (url: URL) => {
        calls3.push(url.pathname)
        return new Response(JSON.stringify(url.pathname === '/index.json' ? indexFile() : extra), { status: 200 })
      }
    }
    await expect(installFlavour(admin(), { flavour: 'website' }, { catalogue: 'https://catalogue.example.test' }, { seams: seams3 })).rejects.toThrow(/nothing in the flavour requires/)
    expect(calls3).toEqual(['/index.json', `/${FLAVOUR_FILE}`])
    // Nothing was installed by any of the refused lists.
    expect(await test.owner.$count(tables.modulePackages)).toBe(0)
  })

  it('refuses an unknown flavour, and a caller without packages.manage', async () => {
    const dir = await mirror()
    try {
      await expect(installFlavour(admin(), { flavour: 'castle' }, { catalogue: dir })).rejects.toMatchObject({ code: 'VALIDATION' })
      const editor = testContext(test.db, { actor: testActor('editor'), releaseKeys, trustedModuleKeys: [] })
      await expect(installFlavour(editor, { flavour: 'website' }, { catalogue: dir })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
