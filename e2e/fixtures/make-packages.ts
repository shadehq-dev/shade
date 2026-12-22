import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateModuleKeys } from '../../shade/modules/packages/packages/server/signatures.ts'
import { buildModulePackage, signModulePackage, transportOf } from '../../shade/module-sdk/tools/package.ts'

/*
 * Makes the e2e tests' server packages, `dev-probe-0.0.1`, `dev-probe-0.0.2` and `dev-probe-0.0.3` (which can do more:
 * a route for accounts, decision 0009, and grants for its own actor, decision 0011, so its consent asks
 * again), from
 * shade/test/testing/fixtures/modules/package-probe, signed with a new key whose private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node fixtures/make-packages.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (PACKAGE_TEST_KEY).
 * Remade on 4 November 2026 (the refinement review) as `shade-module build` makes them, with their signed
 * capabilities declaration and uses.
 */
const repo = fileURLToPath(new URL('../../', import.meta.url))
const source = join(repo, 'shade/test/testing/fixtures/modules/package-probe')
// Inside the shade package, so the module's imports of the SDK and zod resolve while it is built.
const scratch = join(repo, 'shade/.data/make-packages')
const keys = generateModuleKeys()

/** 0.0.3's extra route. */
const accountRoute = 'routes: [\n      { method: \'GET\', path: \'/mine\', auth: \'account\', handler: async () => ({ mine: true }) },'
/** 0.0.3's grants for its own actor (decision 0011). */
const uses = 'shade: \'*\',\n  uses: [\'collections.posts.read\', \'media.update\'],'

for (const version of ['0.0.1', '0.0.2', '0.0.3']) {
  const dir = join(scratch, version)
  rmSync(dir, { recursive: true, force: true })
  cpSync(source, dir, { recursive: true })
  let manifest = readFileSync(join(dir, 'module.ts'), 'utf8').replace(`version: '0.0.1'`, `version: '${version}'`)
  // 0.0.3's user route needs the accounts capability to build.
  if (version === '0.0.3') manifest = manifest.replace('routes: [', accountRoute).replace('shade: \'*\',', uses).replace('capabilities: { http: {},', 'capabilities: { http: {}, accounts: {},')
  writeFileSync(join(dir, 'module.ts'), manifest)
  const { manifest, files } = await buildModulePackage(dir)
  const signed = signModulePackage(manifest, keys.privateKeyPem, 'shade-tests-packages')
  const transport = transportOf({ manifest: signed, files })
  writeFileSync(join(repo, `e2e/fixtures/dev-probe-${version}.shade-module.json`), `${JSON.stringify(transport, null, 2)}\n`)
  console.info(`e2e/fixtures/dev-probe-${version}.shade-module.json: ${manifest.files.map(ref => ref.path).join(', ')}`)
}
rmSync(scratch, { recursive: true, force: true })
console.info(`For e2e/fixtures/trusted-keys.ts: PACKAGE_TEST_KEY = 'shade-tests-packages=${keys.publicKey}'`)
