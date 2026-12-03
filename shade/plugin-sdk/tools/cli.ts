import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { generatePluginKeys } from '../../features/plugin-manager/server/signatures.ts'
import { generatePluginCollections } from './collections.ts'
import { buildPluginPackage, loadPluginManifest, neededDeclaration, packageFileName, signPluginPackage, type PluginPackage } from './package.ts'
import { createPluginRepository } from './template.ts'

/*
 * `shade-plugin`, the plugin SDK's command (decision 0011):
 *   shade-plugin build [folder] [--out <folder>] [--release] → <name>-<version>.shade-plugin.json (--release: a direct fetch is an error)
 *   shade-plugin sign <package> --name <key name> [--key <private key file>]
 *   shade-plugin keys --out <private key file>              → prints the public key for SHADE_TRUSTED_PLUGIN_KEYS
 *   shade-plugin init <name> [--out <folder>]               → a new plugin repository, ./shade-plugin-<name>
 *   shade-plugin collections [folder]                       → server/collections.generated.sql.ts
 *   shade-plugin capabilities [folder]                      → prints the capabilities declaration its manifest needs
 * `sign` reads the private key from --key, else from SHADE_PLUGIN_SIGNING_KEY (CI keeps it as a secret).
 */

const USAGE = `Usage:
  shade-plugin build [folder] [--out <folder>] [--release]
  shade-plugin sign <package> --name <key name> [--key <private key file>]
  shade-plugin keys --out <private key file>
  shade-plugin init <name> [--out <folder>]
  shade-plugin collections [folder]
  shade-plugin capabilities [folder]`

/** Runs one command; returns the exit code. `log` and `fail` print (tests pass their own). */
export async function run(argv: string[], env: NodeJS.ProcessEnv = process.env, log = console.info, fail = console.error): Promise<number> {
  const [command, ...rest] = argv
  const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { out: { type: 'string' }, key: { type: 'string' }, name: { type: 'string' }, release: { type: 'boolean' } } })
  try {
    if (command === 'build') {
      const pkg = await buildPluginPackage(resolve(positionals[0] ?? '.'), { release: values.release, onWarning: message => log(`Warning: ${message}`), onNotice: message => log(`Notice: ${message}`) })
      const out = resolve(values.out ?? '.')
      // `--out dist` in a fresh checkout: the folder may not exist yet.
      mkdirSync(out, { recursive: true })
      const file = join(out, packageFileName(pkg))
      writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`)
      log(`Built ${file}: ${Object.keys(pkg.files).length} files, for SHADE ${pkg.shade}. Sign it before installing.`)
      return 0
    }
    if (command === 'sign') {
      const file = positionals[0]
      const pem = values.key ? readFileSync(values.key, 'utf8') : env.SHADE_PLUGIN_SIGNING_KEY
      if (!file || !values.name || !pem) {
        fail(`${USAGE}\nsign needs a package, --name and a key (--key or SHADE_PLUGIN_SIGNING_KEY).`)
        return 1
      }
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as PluginPackage
      if (pkg.format !== 2) throw new Error(`${file} is not a server package (format 2); sandbox packages are signed with pnpm --filter @shadestack/api plugin:sign`)
      writeFileSync(file, `${JSON.stringify(signPluginPackage(pkg, pem, values.name), null, 2)}\n`)
      log(`Signed ${file} as ${values.name}.`)
      return 0
    }
    if (command === 'keys') {
      if (!values.out) {
        fail(`${USAGE}\nkeys needs --out, the file the private key is written to.`)
        return 1
      }
      if (existsSync(values.out)) {
        // A new key would make every plugin signed with the old one untrusted, and the old one is gone for good.
        fail(`${values.out} exists already: shade-plugin never overwrites a key. Pick another --out, or move the old key away first.`)
        return 1
      }
      const { privateKeyPem, publicKey } = generatePluginKeys()
      writeFileSync(values.out, privateKeyPem, { mode: 0o600, flag: 'wx' })
      log(`Private key written to ${values.out}: keep it secret, never in a repository.\nFor SHADE_TRUSTED_PLUGIN_KEYS: <name>=${publicKey}`)
      return 0
    }
    if (command === 'collections') {
      const { file, collections } = await generatePluginCollections(resolve(positionals[0] ?? '.'))
      log(`Wrote ${file}: the tables of ${collections} collection(s). Next: pnpm db:generate, then review the migration.`)
      return 0
    }
    if (command === 'capabilities') {
      // What its parts need (decision 0011), with what it declares already: to paste into the manifest's `capabilities`.
      const plugin = await loadPluginManifest(resolve(positionals[0] ?? '.'))
      log(`capabilities: ${JSON.stringify(neededDeclaration(plugin), null, 2)}`)
      return 0
    }
    if (command === 'init') {
      const name = positionals[0]
      if (!name) {
        fail(`${USAGE}\ninit needs the plugin's name, in kebab-case (opening-times).`)
        return 1
      }
      const dir = values.out ? resolve(values.out) : resolve(`shade-plugin-${name}`)
      const written = createPluginRepository(name, dir)
      log(`Created ${dir} (${written.length} files). Next: put it in the workspace's plugins/ folder, list it in SHADE_DEV_PLUGINS, pnpm install, pnpm dev.`)
      return 0
    }
    fail(USAGE)
    return 1
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
    return 1
  }
}
