import { NextResponse } from 'next/server'
import { canvasHeaders } from '@shadestack/client/canvas'
import { shadePreviewProxy } from '@shadestack/next'

/**
 * The editor's pages (README: "Pages made in SHADE"): the preview gets its headers and a Content-Security-Policy
 * with a fresh nonce (`shadePreviewProxy`), the canvas its headers (only the admin may frame it). Both answer 400
 * without a token.
 */
export function proxy(request: Request) {
  const url = new URL(request.url)
  if (url.pathname === '/preview') return shadePreviewProxy(request)
  const headers = canvasHeaders(new URL(process.env.SHADE_API_URL ?? '').origin)
  if (!url.searchParams.get('token')) return new Response('Missing preview token', { status: 400, headers })
  const response = NextResponse.next()
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
  return response
}

export const config = { matcher: ['/preview', '/preview/canvas'] }
