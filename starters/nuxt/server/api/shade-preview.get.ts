import { readPreview, shadePreviewHeaders } from '@shadestack/nuxt'

/**
 * The editor's Preview: a page's saved draft for its token (a signed token of ten minutes, checked by SHADE), for
 * `app/pages/preview/index.vue`, with the preview's headers. Part of "Pages made in SHADE" (README).
 */
export default defineEventHandler(async (event) => {
  shadePreviewHeaders(event)
  const preview = await readPreview(site(), getQuery(event).token)
  if (!('page' in preview)) throw createError({ statusCode: preview.status, statusMessage: preview.message })
  const { result } = await renderPage(preview.page)
  return pageData(preview.page, result)
})
