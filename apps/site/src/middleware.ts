import { defineMiddleware } from 'astro:middleware'
import { SHADE_API_URL, SHADE_VISITOR_URL } from 'astro:env/server'
import { previewPolicy } from '@shadecms/astro/content-security'

/**
 * The draft preview (`/preview`) is rendered per request, so the build cannot put a policy in it. It gets the
 * site's Content-Security-Policy as a header here, with the hashes of the inline scripts it rendered, and only the
 * CMS may frame it. Built pages carry theirs as a meta tag (`@shadecms/astro`'s content-security integration). Not in `astro dev`,
 * whose own inline scripts and websocket the policy would block.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next()
  if (!import.meta.env.PROD || context.url.pathname !== '/preview' || !response.headers.get('content-type')?.includes('text/html')) return response
  const html = await response.text()
  const headers = new Headers(response.headers)
  headers.set('content-security-policy', previewPolicy(html, {
    visitorApiUrl: SHADE_VISITOR_URL || SHADE_API_URL,
    mediaBaseUrl: process.env.SHADE_MEDIA_BASE_URL || `${SHADE_API_URL}/uploads`,
    cmsOrigin: SHADE_API_URL
  }))
  return new Response(html, { status: response.status, statusText: response.statusText, headers })
})
