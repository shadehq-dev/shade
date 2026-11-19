import { defineMiddleware } from 'astro:middleware'
import { SHADE_API_URL, SHADE_ACCOUNT_URL } from 'astro:env/server'
import { previewPolicy } from '@shadestack/astro/content-security'

/** The editor's pages: the preview and the canvas. Part of "Pages made in SHADE" (README). */
const EDITOR_PAGES = new Set(['/preview', '/preview/canvas'])

/**
 * The editor's pages get the site's Content-Security-Policy, with the hashes of the inline scripts and styles they
 * wrote, and only the admin may frame them. Not in `astro dev`, whose own scripts the policy would block.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next()
  const path = context.url.pathname.replace(/\/+$/, '') || '/'
  if (!import.meta.env.PROD || !EDITOR_PAGES.has(path) || !response.headers.get('content-type')?.includes('text/html')) return response
  const html = await response.text()
  const headers = new Headers(response.headers)
  headers.set('content-security-policy', previewPolicy(html, {
    accountApiUrl: SHADE_ACCOUNT_URL || SHADE_API_URL,
    mediaBaseUrl: process.env.SHADE_MEDIA_BASE_URL || `${SHADE_API_URL}/uploads`,
    adminOrigin: SHADE_API_URL
  }))
  return new Response(html, { status: response.status, statusText: response.statusText, headers })
})
