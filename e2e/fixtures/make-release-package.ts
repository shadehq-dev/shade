import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateModuleKeys } from '../../shade/modules/packages/packages/server/signatures.ts'
import { buildModulePackage, signModulePackage, transportOf } from '../../shade/module-sdk/tools/package.ts'

/*
 * Makes the e2e tests' release-signed server package, `official-probe-0.0.1.shade-module.json`, from
 * shade/test/testing/fixtures/modules/package-probe under the module name `official-probe`: signed with a test
 * release key under the key id `main`, with `kind: "package"` inside the signed bytes as the release job writes it
 * (decision 0019 point 6.1, batch RS6a). The test release key reaches only the browser tests' API through its
 * `release-keys.json` (e2e/server.ts writes it into the build); the private half is not kept:
 *   pnpm --filter @shadestack/e2e exec node fixtures/make-release-package.ts
 * Then put the printed public key in e2e/fixtures/trusted-keys.ts (RELEASE_TEST_PUBLIC_KEY).
 */
const repo = fileURLToPath(new URL('../../', import.meta.url))
const source = join(repo, 'shade/test/testing/fixtures/modules/package-probe')
// Inside the shade package, so the module's imports of the SDK and zod resolve while it is built.
const scratch = join(repo, 'shade/.data/make-release-package')
const release = generateModuleKeys()

const dir = join(scratch, 'official-probe')
rmSync(dir, { recursive: true, force: true })
cpSync(source, dir, { recursive: true })
// The module's own name everywhere: its tables, actions, collection, migrations and admin texts all start with it.
const rename = (at: string) => {
  for (const entry of readdirSync(at)) {
    const path = join(at, entry)
    if (statSync(path).isDirectory()) rename(path)
    else writeFileSync(path, readFileSync(path, 'utf8').replaceAll('dev-probe', 'official-probe').replaceAll('devProbe', 'officialProbe').replaceAll('dev_probe', 'official_probe'))
  }
}
rename(dir)
// `kind: "package"` goes inside the signed bytes, as the release job puts it there: only such a file signed by a
// release key is an official server package (`trustOf`).
const { manifest, files } = await buildModulePackage(dir)
const signed = signModulePackage({ ...manifest, kind: 'package' } as never, release.privateKeyPem, 'main')
const transport = transportOf({ manifest: signed, files })
writeFileSync(join(repo, 'e2e/fixtures/official-probe-0.0.1.shade-module.json'), `${JSON.stringify(transport, null, 2)}\n`)
rmSync(scratch, { recursive: true, force: true })
console.info('For e2e/fixtures/trusted-keys.ts: RELEASE_TEST_PUBLIC_KEY =', release.publicKey)
