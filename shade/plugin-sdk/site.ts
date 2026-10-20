/*
 * The plugin SDK, site part (`@shadestack/plugin-sdk/site`, decision 0031): the Astro components a plugin's `site/`
 * part may render, with the browser-safe names of the shared part.
 */
export * from './shared'
// The Astro components themselves live in @shadestack/astro (decision 0047), reached inside the repository like core
// is: a dependency on the package would close a cycle in the workspace (@shadestack/astro uses core, core uses this
// SDK). The published SDK imports them through @shadestack/astro, as it imports core through @shadestack/core
// (scripts/release-packages.mjs, decision 0057).
export { default as Image } from '../../packages/astro/src/site/Image.astro'
export { default as RichTextContent } from '../../packages/astro/src/blocks/parts/RichTextContent.astro'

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
