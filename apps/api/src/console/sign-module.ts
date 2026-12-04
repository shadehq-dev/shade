import { readFileSync, writeFileSync } from 'node:fs'
import { signModuleFile } from '@shadestack/core/services'

/**
 * Signs a sandbox package (decision 0011; server packages are signed with `shade-module sign`):
 *   pnpm --filter @shadestack/api module:sign <file.shade-module.json> <private-key-file> <key-name>
 * The signature covers everything in the file; changing anything afterwards makes instances refuse it.
 */
const [file, keyFile, keyName] = process.argv.slice(2)
if (!file || !keyFile || !keyName) {
  console.error('Usage: module:sign <file.shade-module.json> <private-key-file> <key-name>')
  process.exit(1)
}
const signed = signModuleFile(JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>, readFileSync(keyFile, 'utf8'), keyName)
writeFileSync(file, `${JSON.stringify(signed, null, 2)}\n`)
console.info(`Signed ${file} with ${keyName}.`)
