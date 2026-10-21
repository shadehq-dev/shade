import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePluginKeys } from '../../shade/features/plugin-manager/server/signatures'
import { buildPluginPackage, signPluginPackage } from '../../shade/plugin-sdk/tools/package'

/*
 * Makes the e2e tests' plugin packages, `dev-probe-0.0.1`, `dev-probe-0.0.2` and `dev-probe-0.0.3` (which can do more:
 * a route for signed-in visitors, decision 0011, and grants for its own actor, decision 0008, so its consent asks
 * again), from
 * shade/platform/plugins/fixtures/package-probe, signed with a new key whose private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node --import tsx fixtures/make-packages.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (PACKAGE_TEST_KEY).
 */
const repo = fileURLToPath(new URL('../../', import.meta.url))
const source = join(repo, 'shade/platform/plugins/fixtures/package-probe')
// Inside the shade package, so the plugin's imports of the SDK and zod resolve while it is built.
const scratch = join(repo, 'shade/.data/make-packages')
const keys = generatePluginKeys()

/** 0.0.3's extra route. */
const visitorRoute = 'routes: [\n      { method: \'GET\', path: \'/mine\', auth: \'visitor\', handler: async () => ({ mine: true }) },'
/** 0.0.3's grants for its own actor (decision 0008). */
const uses = 'shade: \'*\',\n  uses: [\'collections.posts.read\', \'media.update\'],'

for (const version of ['0.0.1', '0.0.2', '0.0.3']) {
  const dir = join(scratch, version)
  rmSync(dir, { recursive: true, force: true })
  cpSync(source, dir, { recursive: true })
  let manifest = readFileSync(join(dir, 'plugin.ts'), 'utf8').replace(`version: '0.0.1'`, `version: '${version}'`)
  if (version === '0.0.3') manifest = manifest.replace('routes: [', visitorRoute).replace('shade: \'*\',', uses)
  writeFileSync(join(dir, 'plugin.ts'), manifest)
  const pkg = signPluginPackage(await buildPluginPackage(dir), keys.privateKeyPem, 'shade-tests-packages')
  writeFileSync(join(repo, `e2e/fixtures/dev-probe-${version}.shade-plugin.json`), `${JSON.stringify(pkg, null, 2)}\n`)
  console.info(`e2e/fixtures/dev-probe-${version}.shade-plugin.json: ${Object.keys(pkg.files).join(', ')}`)
}
rmSync(scratch, { recursive: true, force: true })
console.info(`For e2e/fixtures/trusted-keys.ts: PACKAGE_TEST_KEY = 'shade-tests-packages=${keys.publicKey}'`)
