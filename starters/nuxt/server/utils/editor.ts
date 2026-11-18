/*
 * The visual editor's part of the site (pages made in SHADE with the website plugin), on the server only: delete the
 * files the README lists under "Pages made in SHADE" when the site doesn't use it.
 */
import { fontFacesCss, hasMainHeading, mergeInteractions, MODE_SCRIPT, renderPublishedPage, startingMode, renderPublishedPart, themeToCss, type PageRenderOptions, type PublishedPage } from '@shadestack/client/render'
import { shadeFromEnv } from '@shadestack/nuxt'

/** The read client with the website plugin's pages, preview and canvas. */
export const site = () => shadeFromEnv()

/** Only the admin may frame the preview and the canvas. */
export const adminOrigin = () => new URL(process.env.SHADE_API_URL ?? '').origin

/**
 * A page's tree resolved with the site data and its data sources' items, read per request; a source that could not be
 * read renders empty (`strict: false`), as a server that keeps going should.
 */
export function renderPage(page: PublishedPage, options: PageRenderOptions = {}) {
  return renderPublishedPage(page, { client: site() }, { ...options, strict: false })
}

/** The site's styles as the last publish compiled them (the website plugin's), or none. */
async function siteStyles(): Promise<string> {
  const response = await fetch(`${(process.env.SHADE_API_URL ?? '').replace(/\/+$/, '')}/api/v1/content/website/styles.css`, { headers: { authorization: `Bearer ${process.env.SHADE_API_TOKEN}` } })
  if (response.status === 404) return ''
  if (!response.ok) throw new Error(`SHADE answered ${response.status} for the site's styles`)
  return response.text()
}

/**
 * The head of a page made in SHADE: the mode it starts in (the theme's default), the colour mode script (with dark
 * colours), the site's styles and the theme after them, so a theme saved since the last publish wins. Compiled and checked by SHADE: written as they are.
 */
export async function pageHead() {
  const [data, styles] = await Promise.all([site().site(), siteStyles()])
  const theme = data.theme
  return {
    locale: data.locale,
    mode: startingMode(theme) ?? null,
    modeScript: theme?.darkColors ? MODE_SCRIPT : null,
    styles,
    theme: theme ? fontFacesCss(data.fontFaces ?? []) + themeToCss(theme) : ''
  }
}

/** What a page made in SHADE shows: its head, its header, the page, its footer and their interactions. */
export async function pageData(page: PublishedPage, result: Awaited<ReturnType<typeof renderPage>>['result']) {
  const part = (given: PublishedPage['header']) => renderPublishedPart(given, page, { client: site() }, { strict: false })
  const [head, header, footer] = await Promise.all([pageHead(), part(page.header), part(page.footer)])
  return {
    head: { ...head, locale: page.locale },
    seo: page.seo,
    // One h1 per page: a page without its own gets its title, for screen readers.
    hiddenTitle: hasMainHeading(page.tree) ? null : page.title,
    result,
    header: header?.result ?? null,
    footer: footer?.result ?? null,
    interactions: mergeInteractions(header?.interactions, page.interactions, footer?.interactions)
  }
}
