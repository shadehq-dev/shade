/*
 * The visual editor's part of the site (pages made in SHADE with the website plugin), on the server only: delete the
 * files the README lists under "Pages made in SHADE" when the site doesn't use it.
 */
import * as env from '$app/env/private'
import { fontFacesCss, hasMainHeading, mergeInteractions, MODE_SCRIPT, renderPublishedPage, renderPublishedPart, startingMode, themeToCss, type PageRenderOptions, type PublishedPage } from '@shadestack/client/render'
import { shadeFromEnv } from '@shadestack/sveltekit'

/** The read client with the website plugin's pages, preview and canvas. */
export const site = () => shadeFromEnv(env)

/** Only the admin may frame the preview and the canvas. */
export const adminOrigin = () => new URL(env.SHADE_API_URL).origin

/**
 * A page's tree resolved with the site data and its data sources' items, read per request; a source that could not be
 * read renders empty (`strict: false`), as a server that keeps going should.
 */
export function renderPage(page: PublishedPage, options: PageRenderOptions = {}) {
  return renderPublishedPage(page, { client: site() }, { ...options, strict: false })
}

/** What a page made in SHADE shows: its header, the page, its footer and their interactions. */
export async function pageData(page: PublishedPage, result: Awaited<ReturnType<typeof renderPage>>['result']) {
  const [header, footer] = await Promise.all([page.header, page.footer].map(part => renderPublishedPart(part, page, { client: site() }, { strict: false })))
  return {
    seo: page.seo,
    locale: page.locale,
    // One h1 per page: a page without its own gets its title, for screen readers.
    hiddenTitle: hasMainHeading(page.tree) ? null : page.title,
    result,
    header: header?.result ?? null,
    footer: footer?.result ?? null,
    interactions: mergeInteractions(header?.interactions, page.interactions, footer?.interactions)
  }
}

/** The site's styles as the last publish compiled them (the website plugin's), or none. */
async function siteStyles(): Promise<string> {
  const response = await fetch(`${env.SHADE_API_URL.replace(/\/+$/, '')}/api/v1/content/website/styles.css`, { headers: { authorization: `Bearer ${env.SHADE_API_TOKEN}` } })
  if (response.status === 404) return ''
  if (!response.ok) throw new Error(`SHADE answered ${response.status} for the site's styles`)
  return response.text()
}

/**
 * The head of a page made in SHADE: the colour mode script (with dark colours), the site's styles and the theme
 * after them, so a theme saved since the last publish wins. Compiled and checked by SHADE: written as they are. With
 * the mode the page starts in (the theme's default), which `hooks.server.ts` writes on `<html>`.
 */
export async function pageHead(): Promise<{ html: string, mode: 'light' | 'dark' | undefined }> {
  const [data, styles] = await Promise.all([site().site(), siteStyles()])
  const theme = data.theme
  const html = [
    theme?.darkColors ? `<script>${MODE_SCRIPT}</script>` : '',
    styles ? `<style data-shade-styles>${styles}</style>` : '',
    theme ? `<style>${fontFacesCss(data.fontFaces ?? []) + themeToCss(theme)}</style>` : ''
  ].join('')
  return { html, mode: startingMode(theme) }
}
