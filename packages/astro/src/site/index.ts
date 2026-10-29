/*
 * The site parts of an Astro site on SHADE (`@shadestack/astro/site`): the header, footer, image and consent banner
 * it renders around pages, and the Lucide icon they use. Pages are trees (`@shadestack/astro/tree`), and plugins
 * bring their site parts (their heads) in their packages.
 */
export { default as Footer } from './Footer.astro'
export { default as Header } from './Header.astro'
export { default as Icon } from './Icon.astro'
export { default as Image } from './Image.astro'
export { siteWords } from './words'
export { default as ConsentBanner } from './ConsentBanner.astro'
