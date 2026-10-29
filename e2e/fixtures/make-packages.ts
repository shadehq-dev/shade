import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePluginKeys } from '../../shade/features/plugin-manager/server/signatures'
import { normalizeAbilities } from '../../shade/kernel/plugins/abilities'
import { abilitiesOfCapabilities } from '../../shade/kernel/plugins/capabilities'
import { buildPluginPackage, signPluginPackage, type PluginPackage } from '../../shade/plugin-sdk/tools/package'

/*
 * Makes the e2e tests' server packages, `dev-probe-0.0.1`, `dev-probe-0.0.2` and `dev-probe-0.0.3` (which can do more:
 * a route for users, decision 0011, and grants for its own actor, decision 0008, so its consent asks
 * again), from
 * shade/kernel/plugins/fixtures/package-probe, signed with a new key whose private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node --import tsx fixtures/make-packages.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (PACKAGE_TEST_KEY).
 *
 * They stay packages as built before the capabilities declaration (decision 0008): their signed list is `abilities`
 * in the old kinds (`visitorRoutes`, `publicRoutes`, `uses`…), not `capabilities`, so the browser tests keep proving
 * that such a package loads and shows the same consent (`capabilitiesFromAbilities`). Remade on 22 October 2026 for the
 * team and users rename: their migrations refer to the team's `team_members`, and 0.0.3's route says `auth: 'user'`.
 * Remade again the same day for the user API: the probe's admin page calls `/api/v1/user/dev-probe/hello`.
 * Remade on 29 October 2026 when blocks were removed (editor plan C9): the site part is a head part.
 */

/** A package as it was built before the capabilities declaration: its signed list in the old kinds. */
function asBuiltBefore(pkg: PluginPackage): PluginPackage {
  const { capabilities, uses, bundled: _bundled, files, adminPlaces, ...head } = pkg as PluginPackage & { capabilities?: Parameters<typeof abilitiesOfCapabilities>[0], uses?: string[], bundled?: string[], adminPlaces?: unknown }
  const abilities = normalizeAbilities({ ...abilitiesOfCapabilities(capabilities ?? {}), uses: uses ?? [] })
  return { ...head, abilities, ...(adminPlaces ? { adminPlaces } : {}), files } as unknown as PluginPackage
}
const repo = fileURLToPath(new URL('../../', import.meta.url))
const source = join(repo, 'shade/kernel/plugins/fixtures/package-probe')
// Inside the shade package, so the plugin's imports of the SDK and zod resolve while it is built.
const scratch = join(repo, 'shade/.data/make-packages')
const keys = generatePluginKeys()

/** 0.0.3's extra route. */
const userRoute = 'routes: [\n      { method: \'GET\', path: \'/mine\', auth: \'user\', handler: async () => ({ mine: true }) },'
/** 0.0.3's grants for its own actor (decision 0008). */
const uses = 'shade: \'*\',\n  uses: [\'collections.posts.read\', \'media.update\'],'

for (const version of ['0.0.1', '0.0.2', '0.0.3']) {
  const dir = join(scratch, version)
  rmSync(dir, { recursive: true, force: true })
  cpSync(source, dir, { recursive: true })
  let manifest = readFileSync(join(dir, 'plugin.ts'), 'utf8').replace(`version: '0.0.1'`, `version: '${version}'`)
  // 0.0.3's user route needs the users capability to build; the package keeps it as `visitorRoutes` (`asBuiltBefore`).
  if (version === '0.0.3') manifest = manifest.replace('routes: [', userRoute).replace('shade: \'*\',', uses).replace('capabilities: { http: {} }', 'capabilities: { http: {}, users: {} }')
  writeFileSync(join(dir, 'plugin.ts'), manifest)
  const pkg = signPluginPackage(asBuiltBefore(await buildPluginPackage(dir)), keys.privateKeyPem, 'shade-tests-packages')
  writeFileSync(join(repo, `e2e/fixtures/dev-probe-${version}.shade-plugin.json`), `${JSON.stringify(pkg, null, 2)}\n`)
  console.info(`e2e/fixtures/dev-probe-${version}.shade-plugin.json: ${Object.keys(pkg.files).join(', ')}`)
}
rmSync(scratch, { recursive: true, force: true })
console.info(`For e2e/fixtures/trusted-keys.ts: PACKAGE_TEST_KEY = 'shade-tests-packages=${keys.publicKey}'`)
