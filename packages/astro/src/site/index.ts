/*
 * The site parts of an Astro site on SHADE (`@shadestack/astro/site`): the image, the consent banner (with its footer
 * link and the gate for a plugin's head part that waits for consent). The words they and the site's frame say (the
 * skip link) are the site data's `words`, in the page's language (batch ES2b). Pages, and their headers and footers, are trees (`@shadestack/astro/tree`), and plugins
 * bring their site parts (their heads) in their packages.
 */
export { default as Image } from './Image.astro'
export { default as ConsentBanner } from './ConsentBanner.astro'
export { default as ConsentSettingsLink } from './ConsentSettingsLink.astro'
export { default as ConsentGate } from './ConsentGate.astro'
