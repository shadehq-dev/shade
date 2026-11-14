/*
 * The visual editor's part of the site (pages made in SHADE with the website plugin): delete the files the README
 * lists under "Pages made in SHADE" when the site doesn't use it.
 */
import { cache } from 'react'
import { findPage, shadeFromEnv } from '@shadestack/next'
import { renderPublishedPage, renderPublishedPart, type PageRenderOptions, type PublishedPage } from '@shadestack/client/render'

/** The read client with the website plugin's pages, preview and canvas, on the server only. */
export const site = () => shadeFromEnv()

/** Only the admin may frame the preview and the canvas. */
export const adminOrigin = () => new URL(process.env.SHADE_API_URL ?? '').origin

/** The published page at a catch-all route's segments, read once per request (the page and its metadata). */
export const pageAt = cache((segments: readonly string[] | undefined) => findPage(site(), segments))

/**
 * A page's tree resolved with the site data and its data sources' items, read per request; a source that could not be
 * read renders empty (`strict: false`), as a server that keeps going should.
 */
export function renderPage(page: PublishedPage, options: PageRenderOptions = {}) {
  return renderPublishedPage(page, { client: site() }, { ...options, strict: false })
}

/** The page's header and footer, resolved as the page is; null for none. */
export async function renderLayout(page: PublishedPage) {
  const [header, footer] = await Promise.all([page.header, page.footer].map(part => renderPublishedPart(part, page, { client: site() }, { strict: false })))
  return { header: header ?? null, footer: footer ?? null }
}

/** The site's styles as the last publish compiled them (the website plugin's), or none. */
export async function siteStyles(): Promise<string> {
  const { SHADE_API_URL = '', SHADE_API_TOKEN = '' } = process.env
  const response = await fetch(`${SHADE_API_URL.replace(/\/+$/, '')}/api/v1/content/website/styles.css`, { headers: { authorization: `Bearer ${SHADE_API_TOKEN}` }, cache: 'no-store' })
  if (response.status === 404) return ''
  if (!response.ok) throw new Error(`SHADE answered ${response.status} for the site's styles`)
  return response.text()
}
