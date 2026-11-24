import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serverMessageKeys as keysIn, serverMessages as messagesIn } from '../../../shade/plugin-sdk/tools/texts.ts'

/*
 * The error messages the API sends, written in the server code of core and the API (decision 0004 point 19). Every one is said
 * by a key of the admin's texts, in English and Dutch; a fixed sentence without its key (a helper called with a
 * sentence only, an issue's `message: '…'` with no `key` after it) is what the test refuses. Messages with values filled
 * in (template strings) are not collected. An installed plugin may still bring its own `errors.nl.json` (decision 0004 point 19
 * point 3); core's fixture plugins are left out.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Every fixed error message without its key in the server code of core and the API: none is left. */
export function serverMessages(): string[] {
  return messagesIn(serverDirs(), SKIP)
}

/** The keys of the errors by key in the server code of core and the API (decision 0004 point 19). */
export function serverMessageKeys(): string[] {
  return keysIn(serverDirs(), SKIP)
}

const SKIP = ['node_modules', 'admin', 'site', 'locales', 'fixtures', 'conformance', 'testing', '.output', '.nuxt', '.data']

function serverDirs(): string[] {
  // The frontend kit's packages whose checks plugins pass on to the admin (a component's tree, styles, interactions):
  // the website plugin's refusals carry them. They are in shade-frontend (decision 0020 point 5), read where the SHADE
  // workspace has it beside this checkout (`frontend/`); a checkout of SHADE alone checks core's and the API's only.
  const kit = join(root, '../frontend/packages')
  const packages = existsSync(kit) ? ['tree', 'styles', 'expressions', 'interactions'].map(name => join(kit, name, 'src')) : []
  return [join(root, 'shade'), join(root, 'apps/api/src'), ...packages]
}
