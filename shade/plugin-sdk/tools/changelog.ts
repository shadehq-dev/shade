import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { changelogOf } from '../contract-guards.ts'

/*
 * Writes the SDK's changelog, CHANGELOG.md, from its contract (contract.json, decision 0009): `pnpm sdk:changelog`
 * after changing the contract. `sdk.test.ts` fails while the file differs from what this writes.
 */
export const CHANGELOG_PATH = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url))

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(CHANGELOG_PATH, changelogOf())
  console.info(`Wrote ${CHANGELOG_PATH}`)
}
