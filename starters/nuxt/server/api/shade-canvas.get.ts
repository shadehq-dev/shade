import { canvasHeaders } from '@shadestack/client/canvas'
import { ShadeApiError } from '@shadestack/nuxt'

/**
 * The visual editor's canvas: the page's draft for its token, every element marked, without its header and footer,
 * for `app/pages/preview/canvas.vue`. Part of "Pages made in SHADE" (README).
 */
export default defineEventHandler(async (event) => {
  for (const [name, value] of Object.entries(canvasHeaders(adminOrigin()))) setResponseHeader(event, name, value)
  const token = getQuery(event).token
  if (typeof token !== 'string' || !token) throw createError({ statusCode: 400, statusMessage: 'Missing preview token' })
  try {
    const page = await site().canvas(token)
    const [{ result }, head] = await Promise.all([renderPage(page, { edit: true }), pageHead()])
    return { head: { ...head, locale: page.locale }, result, adminOrigin: adminOrigin() }
  } catch (error) {
    if (error instanceof ShadeApiError && (error.status === 401 || error.status === 404)) {
      throw createError({ statusCode: error.status, statusMessage: 'This link has expired. Open the page in the editor again.' })
    }
    throw error
  }
})
