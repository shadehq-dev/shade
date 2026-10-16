import { builtinBlocks } from '@shadecms/shade/blocks'
import { builtinCollections } from '@shadecms/shade/collections'
import { PLUGINS } from '@shadecms/shade/plugins/catalog'
import { definitionTexts as textsOf } from '../../../shade/plugin-sdk/tools/texts'

/*
 * The texts that content definitions show in the admin (known issue 3.3): block and collection names, field labels
 * and help, choices, variants and "add" buttons. They are written in English in the code; the admin shows them in
 * Dutch through `i18n/labels/nl.json` (useLabel). Translation keys (`commerce.settings.…`) are left out: they have
 * their own locale files. An installed plugin brings its own `labels.nl.json` (plugin-sdk/tools/texts.ts).
 */

/** Every text a core or catalog definition shows in the admin, except translation keys. */
export function definitionTexts(): string[] {
  return textsOf(
    [...builtinBlocks, ...PLUGINS.flatMap(plugin => plugin.blocks?.definitions ?? [])],
    [...builtinCollections, ...PLUGINS.flatMap(plugin => plugin.collections ?? [])]
  )
}
