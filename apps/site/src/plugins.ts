/**
 * Block components of every plugin: SHADE's own (shade/plugins/site.ts) and those of the plugin packages installed on
 * the CMS, fetched before the build (`virtual:shade/plugin-sites`, roadmap 15.3). A package replaces a plugin of
 * SHADE's with the same blocks. Blocks of plugins that are off never reach a page, because the API only serves the
 * enabled plugins' blocks.
 */
import { getBlock, registerBlock } from '@shadecms/shade/blocks'
import { registerBlockComponents } from '@shadecms/shade/blocks/astro'
import { pluginBlockComponents, pluginBlockDefinitions } from '@shadecms/shade/plugins/site'
import { pluginSites } from 'virtual:shade/plugin-sites'

const installed = Object.assign({}, ...pluginSites.map(site => site.components)) as typeof pluginBlockComponents
registerBlockComponents({ ...Object.fromEntries(Object.entries(pluginBlockComponents).filter(([type]) => !(type in installed))), ...installed })
// Their definitions too: data blocks (the product grid) are resolved by the site like core's.
for (const definition of [...pluginSites.flatMap(site => site.blocks), ...pluginBlockDefinitions]) if (!getBlock(definition.type)) registerBlock(definition)
