/*
 * The features' site parts (decision 0009): Astro components the site app renders around and inside pages.
 * Blocks have their own entry (`@shadecms/shade/blocks/astro`); plugins bring their site parts in their packages.
 */
export { default as Footer } from '../features/layout/site/Footer.astro'
export { default as Header } from '../features/layout/site/Header.astro'
export { default as Image } from '../features/media/site/Image.astro'
export { siteWords } from '../features/layout/site/words'
export { default as ConsentBanner } from '../features/consent/site/ConsentBanner.astro'
