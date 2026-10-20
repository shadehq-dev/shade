/*
 * The site parts of an Astro site on SHADE (`@shadestack/astro/site`): the header, footer, image and consent banner
 * it renders around and inside pages. In core until decision 0017; blocks have their own entry
 * (`@shadestack/astro/components`), and plugins bring their site parts in their packages.
 */
export { default as Footer } from './Footer.astro'
export { default as Header } from './Header.astro'
export { default as Image } from './Image.astro'
export { siteWords } from './words'
export { default as ConsentBanner } from './ConsentBanner.astro'
