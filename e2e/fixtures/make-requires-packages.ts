import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generatePluginKeys } from '../../shade/features/plugin-manager/server/signatures'
import { PluginPackageFile } from '../../shade/features/plugin-manager/shared/packages'
import { signPluginPackage } from '../../shade/plugin-sdk/tools/package'

/*
 * Makes the e2e tests' packages of plugins that build on other plugins (decision 0009), signed with a new key whose
 * private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node --import tsx fixtures/make-requires-packages.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (REQUIRES_TEST_KEY).
 * - `shelf` 1.2.0 shares its collection `shelf-items`;
 * - `reader` 0.1.0 requires shelf ^1.0.0, and its own actor reads and adds shelf items;
 * - `needs-probe` 0.1.0 requires a plugin that is never installed: the seed installs it, and the API leaves it out.
 * Their plugin.mjs imports nothing: these are for the install consent and the start, not to run.
 */
const repo = fileURLToPath(new URL('../../', import.meta.url))
const keys = generatePluginKeys()

const manifest = (fields: Record<string, unknown>) => `export default ${JSON.stringify({ description: 'For the e2e tests of decision 0009', shade: '*', ...fields })}\n`
const packages = [
  { name: 'shelf', version: '1.2.0', capabilities: { sharedCollections: { need: 'required' as const, params: {}, lines: ['shelf-items'] } } },
  { name: 'reader', version: '0.1.0', requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.create', 'collections.shelf-items.read'] },
  { name: 'needs-probe', version: '0.1.0', requires: { 'absent-probe': '^1.0.0' } }
]
for (const { name, version, requires, capabilities = {}, uses = [] } of packages) {
  const pkg = PluginPackageFile.parse({
    format: 2,
    name,
    version,
    shade: '*',
    description: 'For the e2e tests of decision 0009',
    ...(requires ? { requires } : {}),
    capabilities,
    uses,
    adminPlaces: {},
    files: { 'plugin.mjs': manifest({ name, version, ...(requires ? { requires } : {}) }) }
  })
  const file = join(repo, `e2e/fixtures/${name}-${version}.shade-plugin.json`)
  writeFileSync(file, `${JSON.stringify(signPluginPackage(pkg, keys.privateKeyPem, 'shade-tests-requires'), null, 2)}\n`)
  console.info(file)
}
console.info(`For e2e/fixtures/trusted-keys.ts: REQUIRES_TEST_KEY = 'shade-tests-requires=${keys.publicKey}'`)
