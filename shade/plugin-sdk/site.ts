/*
 * The plugin SDK, site part (`@shadecms/shade/plugin/site`, decision 0031): the Astro components a plugin's `site/`
 * part may render, with the browser-safe names of the shared part.
 */
export * from './shared'
export { default as Image } from '../features/media/site/Image.astro'
export { default as RichTextContent } from '../blocks/astro/parts/RichTextContent.astro'
