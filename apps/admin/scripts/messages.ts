import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serverMessageKeys as keysIn, serverMessages as messagesIn } from '../../../shade/plugin-sdk/tools/texts'

/*
 * The fixed error messages the API sends (known issue 3.3), written in English in the server code. The admin shows
 * them in Dutch through `i18n/labels/errors.nl.json` (apiErrorMessage). Messages with values filled in (template
 * strings) are not collected; they stay English. An installed plugin brings its own `errors.nl.json`; core's fixture
 * plugins are left out.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Every fixed error message in the server code of core and the API. */
export function serverMessages(): string[] {
  return messagesIn(serverDirs(), SKIP)
}

/** The keys of the errors by key in the server code of core and the API (decision 0029). */
export function serverMessageKeys(): string[] {
  return keysIn(serverDirs(), SKIP)
}

const SKIP = ['node_modules', 'admin', 'site', 'locales', 'fixtures', 'conformance', 'testing', '.output', '.nuxt', '.data']

function serverDirs(): string[] {
  // The packages whose checks plugins pass on to the admin (a component's tree, styles, interactions): the website
  // plugin's refusals carry them.
  const packages = ['tree', 'styles', 'expressions', 'interactions'].map(name => join(root, 'packages', name, 'src'))
  return [join(root, 'shade'), join(root, 'apps/api/src'), ...packages]
}
