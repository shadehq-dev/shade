import { error } from '@sveltejs/kit'
import { findPage, shadeNoStore } from '@shadestack/sveltekit'
import { pageData, renderPage, site } from '#lib/server/editor.ts'
import type { PageServerLoad } from './$types'

/**
 * Pages made in SHADE's visual editor (the website plugin), at their paths in every language: `/about`, `/en/about`.
 * Part of "Pages made in SHADE" (README). Pages written by hand at the same path win.
 */
export const load: PageServerLoad = async ({ params, setHeaders }) => {
  const page = await findPage(site(), params.slug)
  if (!page) error(404, 'Not found')
  const { result } = await renderPage(page)
  // A page holding a part that is the visitor's own (a server island) is never kept in a shared cache.
  return pageData(page, shadeNoStore(result, setHeaders))
}
