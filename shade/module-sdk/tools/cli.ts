import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { generateModuleKeys } from '../../modules/packages/packages/server/signatures.ts'
import { generateModuleCollections } from './collections.ts'
import { generateModuleEntities } from './entities.ts'
import { buildModulePackage, loadModuleManifest, neededDeclaration, packageDirName, packageTransportName, signModulePackage, transportOf, type ModulePackage } from './package.ts'
import { createModuleRepository } from './template.ts'

/*
 * `shade-module`, the module SDK's command (decision 0011):
 *   shade-module build [folder] [--out <folder>] [--release] → <name>-<version>.shade-module/ (--release: a direct fetch is an error)
 *   shade-module sign <package-dir> --name <key name> [--key <private key file>]
 *   shade-module transport <package-dir> [--out <folder>]       → <name>-<version>.shade-module.json (dashboard upload)
 *   shade-module keys --out <private key file>              → prints the public key for SHADE_TRUSTED_MODULE_KEYS
 *   shade-module init <name> [--out <folder>]               → a new module repository, ./shade-module-<name>
 *   shade-module collections [folder]                       → server/collections.generated.sql.ts
 *   shade-module entities [folder]                          → server/entities.generated.sql.ts
 *   shade-module capabilities [folder]                      → prints the capabilities declaration its manifest needs
 * `sign` reads the private key from --key, else from SHADE_MODULE_SIGNING_KEY (CI keeps it as a secret).
 */

const USAGE = `Usage:
  shade-module build [folder] [--out <folder>] [--release]
  shade-module sign <package-dir> --name <key name> [--key <private key file>]
  shade-module transport <package-dir> [--out <folder>]
  shade-module keys --out <private key file>
  shade-module init <name> [--out <folder>]
  shade-module collections [folder]
  shade-module entities [folder]
  shade-module capabilities [folder]`

/** Runs one command; returns the exit code. `log` and `fail` print (tests pass their own). */
export async function run(argv: string[], env: NodeJS.ProcessEnv = process.env, log = console.info, fail = console.error): Promise<number> {
  const [command, ...rest] = argv
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { out: { type: 'string' }, key: { type: 'string' }, name: { type: 'string' }, release: { type: 'boolean' } } })
  try {
    if (command === 'build') {
      const { manifest, files } = await buildModulePackage(resolve(positionals[0] ?? '.'), { release: values.release, onWarning: message => log(`Warning: ${message}`), onNotice: message => log(`Notice: ${message}`) })
      const out = resolve(values.out ?? '.')
      const dir = join(out, packageDirName(manifest))
      const filesDir = join(dir, 'files')
      mkdirSync(filesDir, { recursive: true })
      // Write the manifest and each file's bytes under its content hash.
      writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
      for (const ref of manifest.files) {
        const content = files.get(ref.path)!
        writeFileSync(join(filesDir, ref.hash), content)
      }
      log(`Built ${dir}: ${manifest.files.length} files, for SHADE ${manifest.shade}. Sign it before installing.`)
      return 0
    }
    if (command === 'sign') {
      const dir = positionals[0]
      const pem = values.key ? readFileSync(values.key, 'utf8') : env.SHADE_MODULE_SIGNING_KEY
      if (!dir || !values.name || !pem) {
        fail(`${USAGE}\nsign needs a package directory, --name and a key (--key or SHADE_MODULE_SIGNING_KEY).`)
        return 1
      }
      const manifestPath = join(dir, 'manifest.json')
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ModulePackage
      if (manifest.format !== 3) throw new Error(`${manifestPath} is not a format 3 server package; sandbox packages are signed with pnpm --filter @shadestack/api module:sign`)
      writeFileSync(manifestPath, `${JSON.stringify(signModulePackage(manifest, pem, values.name), null, 2)}\n`)
      log(`Signed ${manifestPath} as ${values.name}.`)
      return 0
    }
    if (command === 'transport') {
      const dir = positionals[0]
      if (!dir) {
        fail(`${USAGE}\ntransport needs a package directory.`)
        return 1
      }
      const manifestPath = join(dir, 'manifest.json')
      if (!existsSync(manifestPath)) throw new Error(`${manifestPath} not found: build the package first`)
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ModulePackage
      if (manifest.format !== 3) throw new Error(`${manifestPath} is not a format 3 server package`)
      const files = new Map<string, Buffer>()
      for (const ref of manifest.files) {
        const content = readFileSync(join(dir, 'files', ref.hash))
        files.set(ref.path, content)
      }
      const transport = transportOf({ manifest, files })
      const out = resolve(values.out ?? '.')
      const file = join(out, packageTransportName(manifest))
      writeFileSync(file, `${JSON.stringify(transport, null, 2)}\n`)
      log(`Wrote ${file}: the dashboard upload format (manifest + ${manifest.files.length} files as base64).`)
      return 0
    }
    if (command === 'keys') {
      if (!values.out) {
        fail(`${USAGE}\nkeys needs --out, the file the private key is written to.`)
        return 1
      }
      if (existsSync(values.out)) {
        // A new key would make every module signed with the old one untrusted, and the old one is gone for good.
        fail(`${values.out} exists already: shade-module never overwrites a key. Pick another --out, or move the old key away first.`)
        return 1
      }
      const { privateKeyPem, publicKey } = generateModuleKeys()
      writeFileSync(values.out, privateKeyPem, { mode: 0o600, flag: 'wx' })
      log(`Private key written to ${values.out}: keep it secret, never in a repository.\nFor SHADE_TRUSTED_MODULE_KEYS: <name>=${publicKey}`)
      return 0
    }
    if (command === 'collections') {
      const { file, collections } = await generateModuleCollections(resolve(positionals[0] ?? '.'))
      log(`Wrote ${file}: the tables of ${collections} collection(s). Next: pnpm db:generate, then review the migration.`)
      return 0
    }
    if (command === 'entities') {
      const { file, entities } = await generateModuleEntities(resolve(positionals[0] ?? '.'))
      log(`Wrote ${file}: the tables of ${entities} entity declaration(s). Next: pnpm db:generate, then review the migration.`)
      return 0
    }
    if (command === 'capabilities') {
      // What its parts need (decision 0011), with what it declares already: to paste into the manifest's `capabilities`.
      const plugin = await loadModuleManifest(resolve(positionals[0] ?? '.'))
      log(`capabilities: ${JSON.stringify(neededDeclaration(plugin), null, 2)}`)
      return 0
    }
    if (command === 'init') {
      const name = positionals[0]
      if (!name) {
        fail(`${USAGE}\ninit needs the module's name, in kebab-case (opening-times).`)
        return 1
      }
      const dir = values.out ? resolve(values.out) : resolve(`shade-module-${name}`)
      const written = createModuleRepository(name, dir)
      log(`Created ${dir} (${written.length} files). Next: put it in the workspace's modules/ folder, list it in SHADE_DEV_MODULES, pnpm install, pnpm dev.`)
      return 0
    }
    fail(USAGE)
    return 1
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
    return 1
  }
}
