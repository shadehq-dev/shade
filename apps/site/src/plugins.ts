/**
 * Block components of every plugin (shade/plugins/site.ts). Blocks of plugins that are off never reach a page,
 * because the API only serves the enabled plugins' blocks.
 */
import { registerBlockComponents } from '@shadecms/shade/blocks/astro'
import { pluginBlockComponents } from '@shadecms/shade/plugins/site'

registerBlockComponents(pluginBlockComponents)
