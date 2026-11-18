import { dev } from '$app/env'
import * as env from '$app/env/private'
import { sequence, type Handle } from '@sveltejs/kit/hooks'
import { canvasHeaders } from '@shadestack/client/canvas'
import { headOf, scriptHashes } from '@shadestack/client/content-security'
import { shadePreviewHandle } from '@shadestack/sveltekit/preview'

/**
 * The visual editor's canvas: never cached, indexed or sent on as a referrer, and only the admin may frame it (added
 * to the policy SvelteKit writes for `kit.csp`).
 */
const canvas: Handle = async ({ event, resolve }) => {
  const response = await resolve(event)
  if (event.route.id?.replace(/\/\([^)]*\)/g, '') !== '/preview/canvas') return response
  const { 'content-security-policy': frame, ...others } = canvasHeaders(new URL(env.SHADE_API_URL).origin)
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(others)) headers.set(name, value)
  const policy = headers.get('content-security-policy')
  headers.set('content-security-policy', policy ? `${policy}; ${frame}` : frame!)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

/**
 * The inline scripts the page's `<head>` holds (the theme's colour mode script, written in `<svelte:head>`) allowed by
 * their hash in the policy SvelteKit writes for `csp`, which otherwise allows only its own. What the rendered body
 * holds never is. As `shadePreviewHandle` does for the preview.
 */
const headScripts: Handle = async ({ event, resolve }) => {
  const response = await resolve(event)
  const policy = response.headers.get('content-security-policy')
  if (!policy || !response.headers.get('content-type')?.includes('text/html')) return response
  const html = await response.text()
  const hashes = scriptHashes(headOf(html))
  const headers = new Headers(response.headers)
  if (hashes.length) headers.set('content-security-policy', policy.replace(/(^|;\s*)script-src(?=\s|;|$)/, `$1script-src ${hashes.join(' ')}`))
  return new Response(html, { status: response.status, statusText: response.statusText, headers })
}

/**
 * The mode a page made in SHADE starts in (the theme's default, which `(shade)/+layout.server.ts` reads) on `<html>`,
 * where the colour mode script and the mode switch look for it.
 */
const startingMode: Handle = ({ event, resolve }) => resolve(event, {
  transformPageChunk: ({ html }) => event.locals.shadeMode ? html.replace('<html lang="en">', `<html lang="en" data-shade-mode="${event.locals.shadeMode}">`) : html
})

/**
 * The editor's pages (README: "Pages made in SHADE"): the preview's headers and policy, and the canvas's; the head's
 * scripts on every page; and the mode a page starts in.
 */
export const handle = sequence(shadePreviewHandle(env, dev), canvas, headScripts, startingMode)
