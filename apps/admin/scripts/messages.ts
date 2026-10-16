import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serverMessages as messagesIn } from '../../../shade/plugin-sdk/tools/texts'

/*
 * The fixed error messages the API sends (known issue 3.3), written in English in the server code. The admin shows
 * them in Dutch through `i18n/labels/errors.nl.json` (apiErrorMessage). Messages with values filled in (template
 * strings) are not collected; they stay English. An installed plugin brings its own `errors.nl.json`; core's fixture
 * plugins are left out.
 */

const root = fileURLToPath(new URL('../../../', import.meta.url))

/** Every fixed error message in the server code of core, the catalog's plugins and the API. */
export function serverMessages(): string[] {
  return messagesIn([join(root, 'shade'), join(root, 'apps/api/src')], ['node_modules', 'admin', 'site', 'locales', 'fixtures', '.output', '.nuxt', '.data'])
}
