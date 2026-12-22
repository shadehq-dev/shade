import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateModuleKeys } from '../../shade/modules/packages/packages/server/signatures.ts'
import { ModulePackageFile } from '../../shade/modules/packages/packages/shared/packages.ts'
import { signModulePackage, transportOf } from '../../shade/module-sdk/tools/package.ts'

/*
 * Makes the e2e tests' packages of modules that build on other modules (decision 0012), signed with a new key whose
 * private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node fixtures/make-requires-packages.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (REQUIRES_TEST_KEY).
 * - `shelf` 1.2.0 shares its collection `shelf-items`;
 * - `reader` 0.1.0 requires shelf ^1.0.0, and its own actor reads and adds shelf items;
 * - `needs-probe` 0.1.0 requires a module that is never installed: the seed installs it, and the API leaves it out.
 * Their module.mjs imports nothing: these are for the install consent and the start, not to run.
 */
const repo = fileURLToPath(new URL('../../', import.meta.url))
const keys = generateModuleKeys()

const manifest = (fields: Record<string, unknown>) => `export default ${JSON.stringify({ description: 'For the e2e tests of decision 0012', shade: '*', ...fields })}\n`
const packages = [
  { name: 'shelf', version: '1.2.0', capabilities: { sharedCollections: { need: 'required' as const, params: {}, lines: ['shelf-items'] } } },
  { name: 'reader', version: '0.1.0', requires: { shelf: '^1.0.0' }, uses: ['collections.shelf-items.create', 'collections.shelf-items.read'] },
  { name: 'needs-probe', version: '0.1.0', requires: { 'absent-probe': '^1.0.0' } }
]
for (const { name, version, requires, capabilities = {}, uses = [] } of packages) {
  const code = Buffer.from(manifest({ name, version, ...(requires ? { requires } : {}) }), 'utf8')
  const hash = createHash('sha256').update(code).digest('hex')
  const pkg = ModulePackageFile.parse({
    format: 3,
    name,
    version,
    shade: '*',
    description: 'For the e2e tests of decision 0012',
    ...(requires ? { requires } : {}),
    capabilities,
    uses,
    dashPlaces: {},
    files: [{ path: 'module.mjs', hash, size: code.length }]
  })
  const signed = signModulePackage(pkg, keys.privateKeyPem, 'shade-tests-requires')
  const transport = transportOf({ manifest: signed, files: new Map([['module.mjs', code]]) })
  const file = join(repo, `e2e/fixtures/${name}-${version}.shade-module.json`)
  writeFileSync(file, `${JSON.stringify(transport, null, 2)}\n`)
  console.info(file)
}
console.info(`For e2e/fixtures/trusted-keys.ts: REQUIRES_TEST_KEY = 'shade-tests-requires=${keys.publicKey}'`)
