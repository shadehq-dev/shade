/**
 * Block components of every plugin (shade/plugins/site.ts). Blocks of plugins that are off never reach a page,
 * because the API only serves the enabled plugins' blocks.
 */
import { getBlock, registerBlock } from '@shadecms/shade/blocks'
import { registerBlockComponents } from '@shadecms/shade/blocks/astro'
import { pluginBlockComponents, pluginBlockDefinitions } from '@shadecms/shade/plugins/site'

registerBlockComponents(pluginBlockComponents)
// Their definitions too: data blocks (the product grid) are resolved by the site like core's.
for (const definition of pluginBlockDefinitions) if (!getBlock(definition.type)) registerBlock(definition)
