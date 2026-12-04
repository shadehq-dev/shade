import { writeFileSync } from 'node:fs'
import { generateModuleKeys } from '@shadestack/core/services'

/**
 * Makes a key pair for signing modules: server packages and sandbox packages (decision 0011):
 *   pnpm --filter @shadestack/api plugin:keys <name> [private-key-file]
 * Writes the private key (keep it secret, never in the repository) and prints the line for an instance's
 * `SHADE_TRUSTED_MODULE_KEYS`.
 */
const [name, file = `${process.argv[2] ?? 'plugins'}.private.pem`] = process.argv.slice(2)
if (!name || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) {
  console.error('Usage: plugin:keys <name> [private-key-file]   (name: lowercase letters, digits and dashes, e.g. rg-digital)')
  process.exit(1)
}
const { privateKeyPem, publicKey } = generateModuleKeys()
writeFileSync(file, privateKeyPem, { mode: 0o600, flag: 'wx' })
console.info(`Private key written to ${file}. Keep it secret.`)
console.info(`For instances that trust it:\nSHADE_TRUSTED_MODULE_KEYS=${name}=${publicKey}`)
