import { canvasHeaders, readCanvasRequest } from '@shadestack/client/canvas'
import { ShadeApiError } from '@shadestack/next'
import { toHtml } from '@shadestack/render'
import { adminOrigin, renderPage, site } from '@/editor/shade'

/**
 * The canvas's renders (`POST /preview/canvas/render`): the editor's unsaved tree with its token (same host only, at
 * most 2 MB), rendered as the canvas page renders it: what goes inside `<main>`, as the rendering core's own HTML
 * (Next.js keeps `react-dom/server` out of route handlers). An expired token answers 401. Part of "Pages made in
 * SHADE" (README).
 */
export async function POST(request: Request): Promise<Response> {
  const headers = canvasHeaders(adminOrigin())
  const body = await readCanvasRequest(request)
  if (body instanceof Response) return body
  try {
    const page = await site().canvas(body.token)
    const { result } = await renderPage(page, { tree: body.tree, edit: true })
    return new Response(toHtml(result.nodes), { headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } })
  } catch (error) {
    if (error instanceof ShadeApiError && (error.status === 401 || error.status === 404)) return new Response('This link has expired', { status: 401, headers })
    throw error
  }
}
