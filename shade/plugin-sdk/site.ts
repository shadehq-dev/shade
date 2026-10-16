/*
 * The plugin SDK, site part (`@shadecms/shade/plugin/site`, decision 0031): the Astro components a plugin's `site/`
 * part may render, with the browser-safe names of the shared part.
 */
export * from './shared'
export { default as Image } from '../features/media/site/Image.astro'
export { default as RichTextContent } from '../blocks/astro/parts/RichTextContent.astro'

/**
 * What a site part's `head` component (decision 0047) receives: rendered in every page's `<head>` while the plugin
 * is on, also in the editors' preview (`preview`), where most head parts render nothing.
 */
export interface SiteHeadProps {
  /** Where visitors' browsers reach the visitor routes, without trailing slash (`/api/v1/visitor/<plugin>/…`). */
  visitorApiUrl: string
  /** The page's language. */
  locale: string
  /** True in the editors' preview of drafts. */
  preview: boolean
}
