import { builtinCollections } from '@shadestack/core/collections'
import { definitionTexts as textsOf } from '../../../shade/plugin-sdk/tools/texts'

/*
 * The texts that content definitions show in the admin (known issue 3.3): collection names, field labels and help,
 * choices and "add" buttons. They are written in English in the code; the admin shows them in
 * Dutch through each feature's `admin/locales/labels.nl.json` (useLabel). Translation keys (`commerce.settings.…`) are left out: they have
 * their own locale files. A plugin brings its own `labels.nl.json` (plugin-sdk/tools/texts.ts).
 */

/** Every text a core definition shows in the admin, except translation keys. */
export function definitionTexts(): string[] {
  return textsOf(builtinCollections)
}
