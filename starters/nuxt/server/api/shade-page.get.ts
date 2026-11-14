import { findPage, shadeNoStore } from '@shadestack/nuxt'

/**
 * A page made in SHADE's visual editor at `path`, for `app/pages/[...slug].vue` (the token stays on the server). Part
 * of "Pages made in SHADE" (README).
 */
export default defineEventHandler(async (event) => {
  const path = String(getQuery(event).path ?? '')
  const page = await findPage(site(), path.split('/').filter(Boolean))
  if (!page) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const { result } = await renderPage(page)
  // A page holding a part that is the visitor's own (a server island): its JSON is never kept in a shared cache.
  return pageData(page, shadeNoStore(event, result))
})
