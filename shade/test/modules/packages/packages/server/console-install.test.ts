import '../../../../../exports/register-modules.ts'
import { fileURLToPath } from 'node:url'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase, type TestDatabase } from '../../../../../kernel/db/testing.ts'
import * as tables from '../../../../../exports/tables-all.ts'
import { generateModuleKeys } from '../../../../../modules/packages/packages/server/signatures.ts'
import { installModulePackageFromFile } from '../../../../../modules/packages/packages/server/console-install.ts'
import { buildModulePackage, signModulePackage, type ModulePackage } from '../../../../../module-sdk/tools/package.ts'
import { testActor, testContext } from '../../../../testing/context.ts'

/*
 * `shade module install <file>` (batch RS6e, offline): one signed package from a file goes through the same path a
 * manual upload takes — checked against the image's release keys, the revocations and the operator's keys, every
 * capability consented to as the console's, audited as `cli` — and runs after the next restart. A package the
 * check refuses is not installed.
 */

const probe = fileURLToPath(new URL('../../../../testing/fixtures/modules/dev-probe', import.meta.url))

const main = generateModuleKeys()
const operator = generateModuleKeys()
const releaseKeys = [{ id: 'main', publicKey: main.publicKey, slot: 'main' as const }]

describe('installing one package from a file as the console (batch RS6e)', () => {
  let test: TestDatabase
  let manifest: ModulePackage
  let files: Map<string, Buffer>

  const ctx = (): ServiceContext => testContext(test.db, { actor: testActor('admin'), via: 'cli', trustedModuleKeys: [{ name: 'rg-digital', publicKey: operator.publicKey }], releaseKeys })
  /** An official package: signed by the test release key, `kind: "package"` inside the signed bytes. */
  const official = (name: string) => signModulePackage({ ...manifest, name, kind: 'package' } as unknown as ModulePackage, main.privateKeyPem, 'main')

  beforeAll(async () => {
    test = await createTestDatabase()
    const built = await buildModulePackage(probe)
    manifest = built.manifest
    files = built.files
  }, 60_000)
  afterAll(async () => {
    await test.drop()
  })
  afterEach(async () => {
    await test.owner.delete(tables.modulePackages)
    await test.owner.delete(tables.moduleRevocations)
  })

  it('installs a release-signed package from a file, consenting to everything it asks, audited as the console', async () => {
    const summary = await installModulePackageFromFile(ctx(), official('console-probe'), files)
    expect(summary).toMatchObject({ name: 'console-probe' })
    const [row] = await test.owner.select().from(tables.modulePackages)
    expect(row).toMatchObject({ name: 'console-probe', signer: 'official' })
    const [audit] = await test.owner.select({ action: tables.auditLog.action, via: tables.auditLog.via }).from(tables.auditLog).where(eq(tables.auditLog.action, 'packages.install'))
    expect(audit).toMatchObject({ action: 'packages.install', via: 'cli' })
  })

  it('installs an operator-signed package, and refuses an unsigned one', async () => {
    const signed = signModulePackage({ ...manifest, name: 'operator-probe', kind: 'package' } as unknown as ModulePackage, operator.privateKeyPem, 'rg-digital')
    const summary = await installModulePackageFromFile(ctx(), signed, files)
    expect(summary.name).toBe('operator-probe')
    await expect(installModulePackageFromFile(ctx(), { ...manifest, name: 'unsigned-probe', kind: 'package' }, files)).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(await test.owner.$count(tables.modulePackages)).toBe(1)
  })
})
