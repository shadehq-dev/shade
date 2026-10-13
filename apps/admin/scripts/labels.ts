import { builtinBlocks } from '@shadecms/shade/blocks'
import { builtinCollections } from '@shadecms/shade/collections'
import { PLUGINS } from '@shadecms/shade/plugins/catalog'

/*
 * The texts that content definitions show in the admin (known issue 3.3): block and collection names, field labels
 * and help, choices, variants and "add" buttons. They are written in English in the code; the admin shows them in
 * Dutch through `i18n/labels/nl.json` (useLabel). Translation keys (`commerce.settings.…`) are left out: they have
 * their own locale files.
 */

const KEY = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/

interface Node { [key: string]: unknown }

function fromFields(fields: unknown, out: Set<string>): void {
  if (!Array.isArray(fields)) return
  for (const field of fields as Node[]) {
    for (const key of ['label', 'help', 'addLabel', 'placeholder'] as const) if (typeof field[key] === 'string') out.add(field[key] as string)
    if (Array.isArray(field.options)) for (const option of field.options as Node[]) if (typeof option.label === 'string') out.add(option.label)
    fromFields(field.fields, out)
  }
}

/** Every text a core or catalog definition shows in the admin, except translation keys. */
export function definitionTexts(): string[] {
  const out = new Set<string>()
  const blocks = [...builtinBlocks, ...PLUGINS.flatMap(plugin => plugin.blocks?.definitions ?? [])] as unknown as Node[]
  for (const block of blocks) {
    for (const key of ['label', 'description'] as const) if (typeof block[key] === 'string') out.add(block[key] as string)
    if (Array.isArray(block.variants)) for (const variant of block.variants as Node[]) if (typeof variant.label === 'string') out.add(variant.label)
    fromFields(block.fields, out)
  }
  const collections = [...builtinCollections, ...PLUGINS.flatMap(plugin => plugin.collections ?? [])] as unknown as Node[]
  for (const collection of collections) {
    const labels = collection.labels as { singular?: string, plural?: string } | undefined
    if (labels?.singular) out.add(labels.singular)
    if (labels?.plural) out.add(labels.plural)
    const group = (collection.admin as { group?: string } | undefined)?.group
    if (group) out.add(group)
    fromFields(collection.fields, out)
  }
  return [...out].filter(text => text.trim() && !KEY.test(text)).sort()
}
